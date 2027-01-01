// GitHub and GitLab behind one shape. Which of the two a project is on, and a
// pull request (on GitLab a merge request) for a branch of it. The requests are
// the same whoever carries them: caretaker with the project's token, or `gh api`
// and `glab api` with the sign-in of this computer, which caretaker never reads
// out to anyone.

import { execFile } from 'node:child_process';
import type { ForgeKind, ProjectConfig, RequestNow } from '../types.js';
import { commandEnv } from '../harness/tools/builtin/shell-env.js';
import { CodedError } from './coded.js';
import { decrypt, isEncrypted } from './encryption.js';
import { readOriginRemote } from './project_file.js';
import { projectWorkingDir } from './task_git.js';

export interface Forge {
  /** null: nobody said which service this host is. */
  kind: ForgeKind | null;
  host: string;
  /** Of its web pages, without a final slash. */
  web: string;
  /** `owner/name`, on GitLab also with groups in between. */
  repo: string;
}

/** Who carries the requests. */
export type ForgeAccess = { by: 'token'; token: string } | { by: 'gh' | 'glab' };

export interface ForgeRequest {
  number: number;
  url: string;
}

const CLI = { github: 'gh', gitlab: 'glab' } as const;
const NAMES = { github: 'GitHub', gitlab: 'GitLab' } as const;
const TIMEOUT_MS = 60_000;
/** Names these two give to ssh on the https port. */
const SSH_HOSTS: Record<string, string> = { 'ssh.github.com': 'github.com', 'altssh.gitlab.com': 'gitlab.com' };

/** Null for what has no host, such as a path. `web` is the address written in
 *  the project, for a service whose pages are elsewhere than its remote says. */
export function parseRemote(remote: string, web?: string | null): Omit<Forge, 'kind'> | null {
  let url: URL;
  let pages: URL;
  try {
    url = new URL(remote);
    pages = web?.trim() ? new URL(web.trim()) : url;
  } catch {
    return null;
  }
  if (!url.host || !/^https?:$/.test(pages.protocol)) return null;
  let path = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  const under = web?.trim() ? pages.pathname.replace(/^\/+|\/+$/g, '') : '';
  if (under && path.startsWith(`${under}/`)) path = path.slice(under.length + 1);
  if (!/^[^/]+(\/[^/]+)+$/.test(path)) return null;
  const host = SSH_HOSTS[pages.host] ?? pages.host;
  return { host, web: `${pages.protocol}//${host}${under ? `/${under}` : ''}`, repo: path };
}

export function officialKind(host: string): ForgeKind | null {
  if (host === 'github.com' || host.endsWith('.ghe.com')) return 'github';
  return host === 'gitlab.com' ? 'gitlab' : null;
}

/** The sign-in gh and glab take from the environment, which is otherwise kept
 *  from what caretaker starts. */
export function cliEnv(): Record<string, string> {
  const names = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN'];
  return Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : [])));
}

interface Ran {
  ok: boolean;
  missing: boolean;
  stdout: string;
  stderr: string;
}
function run(cmd: string, args: string[], env: Record<string, string> = {}, input = ''): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { env: { ...commandEnv(), ...cliEnv(), NO_COLOR: '1', GH_PROMPT_DISABLED: '1', ...env }, timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) =>
        resolve({
          ok: !err,
          missing: (err as NodeJS.ErrnoException | null)?.code === 'ENOENT',
          stdout,
          stderr: stderr || (err?.killed ? `${cmd}: no answer after ${TIMEOUT_MS / 1000} s` : ''),
        }),
    );
    // One that ended without reading it is told by its exit.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

/** From what is on this computer: `auth status` would ask every host, and wait
 *  for the one that does not answer. */
export async function signedIn(kind: ForgeKind, host: string): Promise<boolean> {
  const { ok, stdout } =
    kind === 'github'
      ? await run('gh', ['auth', 'token', '--hostname', host])
      : await run('glab', ['config', 'get', 'token', '--host', host]);
  return ok && stdout.trim() !== '';
}

/** Null when the project has no remote with a host. */
export async function projectForge(project: ProjectConfig): Promise<Forge | null> {
  const remote = project.repositoryUrl?.trim() || (await readOriginRemote(projectWorkingDir(project)));
  const at = remote ? parseRemote(remote, project.forgeUrl) : null;
  if (!at) return null;
  const known = project.forge || officialKind(at.host);
  if (known) return { ...at, kind: known };
  const [gh, glab] = await Promise.all([signedIn('github', at.host), signedIn('gitlab', at.host)]);
  return { ...at, kind: gh ? 'github' : glab ? 'gitlab' : null };
}

/** The project's own token first: it was given for this project. */
export async function forgeAccess(project: ProjectConfig, forge: Forge): Promise<ForgeAccess | null> {
  const token = project.repositoryUrl?.trim() && project.repositoryToken;
  if (token) return { by: 'token', token: isEncrypted(token) ? decrypt(token) : token };
  return forge.kind && (await signedIn(forge.kind, forge.host)) ? { by: CLI[forge.kind] } : null;
}

export function apiBase({ kind, host, web }: Forge): string {
  if (kind === 'gitlab') return `${web}/api/v4`;
  if (host === 'github.com') return 'https://api.github.com';
  return host.endsWith('.ghe.com') ? `https://api.${host}` : `${web}/api/v3`;
}

/** What a refusal says, in the shapes the two use. */
export function refusalText(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return '';
  }
  const words = (v: unknown): string[] =>
    typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(words) : v && typeof v === 'object' ? Object.values(v).flatMap(words) : [];
  const { message, error, error_description, errors } = (parsed ?? {}) as Record<string, unknown>;
  const details = Array.isArray(errors) ? errors.map((e) => (e && typeof e === 'object' && 'message' in e ? (e as { message: unknown }).message : typeof e === 'string' ? e : null)) : [];
  return [...new Set([...words(message), ...words(error_description ?? error), ...words(details)])].join(' ').slice(0, 1000);
}

const loopback = (url: URL): boolean => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);

const refusedBy = (forge: Forge, why: string) => new CodedError('error.requestFailed', { service: NAMES[forge.kind!] }, ` ${why.trim()}`);

async function callText(forge: Forge, access: ForgeAccess, method: 'GET' | 'POST', path: string, body?: object): Promise<string> {
  const refused = (why: string) => refusedBy(forge, why);
  let text: string;
  if (access.by === 'token') {
    const url = new URL(`${apiBase(forge)}/${path}`);
    if (url.protocol !== 'https:' && !loopback(url)) throw new CodedError('error.requestNotHttps');
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${access.token}`,
          accept: forge.kind === 'github' ? 'application/vnd.github+json' : 'application/json',
          'user-agent': 'caretaker',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await res.text();
    } catch (err) {
      const { message, cause } = err as Error;
      throw refused((cause as Error | undefined)?.message || message);
    }
    if (!res.ok) throw refused(`${refusalText(text)} (HTTP ${res.status})`);
  } else {
    const ran = await run(
      access.by,
      // glab refuses a host with a port as an argument, and takes it from here.
      ['api', ...(access.by === 'gh' ? ['--hostname', forge.host] : []), '-X', method, path, '-H', 'content-type: application/json', ...(body ? ['--input', '-'] : [])],
      access.by === 'glab' ? { GITLAB_HOST: forge.host } : {},
      body ? JSON.stringify(body) : '',
    );
    if (!ran.ok) throw refused(refusalText(ran.stdout) || ran.stderr.slice(-1000) || access.by);
    text = ran.stdout;
  }
  return text;
}

async function call<T>(forge: Forge, access: ForgeAccess, method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const text = await callText(forge, access, method, path, body);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw refusedBy(forge, 'the answer is not JSON');
  }
}

const PAGE = 100;
/** Every page of a list, up to a limit that only a broken one reaches. */
async function callAll<T>(forge: Forge, access: ForgeAccess, path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= 10; page++) {
    const some = await call<T[]>(forge, access, 'GET', `${path}?per_page=${PAGE}&page=${page}`);
    all.push(...some);
    if (some.length < PAGE) break;
  }
  return all;
}

const gitlabProject = (forge: Forge): string => `projects/${encodeURIComponent(forge.repo)}`;
const githubRepo = (forge: Forge): string => `repos/${forge.repo.split('/').map(encodeURIComponent).join('/')}`;
type GithubPull = {
  number: number;
  html_url: string;
  state: string;
  merged?: boolean;
  /** null while GitHub is working it out. */
  mergeable?: boolean | null;
  updated_at?: string;
  head: { sha: string };
  base: { ref: string };
};
type GitlabMerge = {
  iid: number;
  web_url: string;
  state: string;
  sha: string | null;
  target_branch: string;
  has_conflicts?: boolean;
  updated_at?: string;
  user_notes_count?: number;
  head_pipeline?: { id: number; project_id?: number; status: string } | null;
};
const ofGithub = (p: GithubPull): ForgeRequest => ({ number: p.number, url: p.html_url });
const ofGitlab = (m: GitlabMerge): ForgeRequest => ({ number: m.iid, url: m.web_url });

export async function defaultBranch(forge: Forge, access: ForgeAccess): Promise<string> {
  const { default_branch } = await call<{ default_branch: string }>(forge, access, 'GET', forge.kind === 'github' ? githubRepo(forge) : gitlabProject(forge));
  return default_branch;
}

/** The one still open for this branch, whoever opened it. */
export async function openRequestOf(forge: Forge, access: ForgeAccess, branch: string): Promise<ForgeRequest | null> {
  if (forge.kind === 'github') {
    const query = new URLSearchParams({ state: 'open', head: `${forge.repo.split('/')[0]}:${branch}` });
    const [pull] = await call<GithubPull[]>(forge, access, 'GET', `${githubRepo(forge)}/pulls?${query}`);
    return pull ? ofGithub(pull) : null;
  }
  const query = new URLSearchParams({ state: 'opened', source_branch: branch });
  const [merge] = await call<GitlabMerge[]>(forge, access, 'GET', `${gitlabProject(forge)}/merge_requests?${query}`);
  return merge ? ofGitlab(merge) : null;
}

export async function createRequest(
  forge: Forge,
  access: ForgeAccess,
  { branch, base, title, body }: { branch: string; base: string; title: string; body: string },
): Promise<ForgeRequest> {
  return forge.kind === 'github'
    ? ofGithub(await call<GithubPull>(forge, access, 'POST', `${githubRepo(forge)}/pulls`, { head: branch, base, title, body }))
    : ofGitlab(
        await call<GitlabMerge>(forge, access, 'POST', `${gitlabProject(forge)}/merge_requests`, {
          source_branch: branch,
          target_branch: base,
          title,
          description: body,
        }),
      );
}

type Check = { name: string; state: 'running' | 'passed' | 'failed' };
const MAX_FAILED = 20;

function sumUp(checks: Check[]): Pick<RequestNow, 'checks' | 'failed'> {
  const failed = [...new Set(checks.filter((c) => c.state === 'failed').map((c) => c.name.slice(0, 100)))].slice(0, MAX_FAILED);
  // Until the last has ended, there may be more to say.
  const state = checks.length === 0 ? null : checks.some((c) => c.state === 'running') ? 'running' : failed.length > 0 ? 'failed' : 'passed';
  return { checks: state, failed: state === 'failed' ? failed : [] };
}

interface GithubRun {
  name: string;
  status: string;
  conclusion: string | null;
}
/** Those that wait for a person (an approval) say nothing of the work. */
const githubCheck = ({ name, status, conclusion }: GithubRun): Check[] =>
  status === 'queued' || status === 'in_progress'
    ? [{ name, state: 'running' }]
    : status !== 'completed' || conclusion === 'action_required'
      ? []
      : [{ name, state: ['success', 'neutral', 'skipped'].includes(conclusion ?? '') ? 'passed' : 'failed' }];

async function githubChecks(forge: Forge, access: ForgeAccess, sha: string): Promise<Pick<RequestNow, 'checks' | 'failed'>> {
  const get = <T>(path: string) => call<T>(forge, access, 'GET', `${githubRepo(forge)}/${path}`).catch(() => null);
  const [runs, old] = await Promise.all([
    get<{ check_runs: GithubRun[] }>(`commits/${sha}/check-runs?per_page=100`).then(
      // A token made for one repository may not read checks, but may read what Actions ran.
      async (r) => r?.check_runs ?? (await get<{ workflow_runs: GithubRun[] }>(`actions/runs?head_sha=${sha}&per_page=100`))?.workflow_runs ?? null,
    ),
    // What services that are not GitHub apps leave on a commit.
    get<{ statuses: { context: string; state: string }[] }>(`commits/${sha}/status?per_page=100`),
  ]);
  if (!runs && !old?.statuses.length) return { checks: 'unknown', failed: [] };
  return sumUp([
    ...(runs ?? []).flatMap(githubCheck),
    ...(old?.statuses ?? []).map(({ context, state }): Check => ({ name: context, state: state === 'pending' ? 'running' : state === 'success' ? 'passed' : 'failed' })),
  ]);
}

async function gitlabChecks(forge: Forge, access: ForgeAccess, pipeline: GitlabMerge['head_pipeline']): Promise<Pick<RequestNow, 'checks' | 'failed'>> {
  if (!pipeline || pipeline.status === 'skipped') return { checks: null, failed: [] };
  // `manual`: what was to run has run, the rest waits for a person.
  if (pipeline.status === 'success' || pipeline.status === 'manual') return { checks: 'passed', failed: [] };
  if (pipeline.status !== 'failed' && pipeline.status !== 'canceled') return { checks: 'running', failed: [] };
  const project = pipeline.project_id ? `projects/${pipeline.project_id}` : gitlabProject(forge);
  const jobs = await call<{ name: string; allow_failure?: boolean }[]>(forge, access, 'GET', `${project}/pipelines/${pipeline.id}/jobs?scope[]=failed&per_page=100`).catch(() => []);
  return { ...sumUp(jobs.filter((j) => !j.allow_failure).map(({ name }) => ({ name, state: 'failed' }))), checks: 'failed' };
}

/** How a request is going on its site. `touched` changes with every comment. */
export async function readRequest(forge: Forge, access: ForgeAccess, number: number): Promise<{ now: RequestNow; touched: string }> {
  if (forge.kind === 'github') {
    const pull = await call<GithubPull>(forge, access, 'GET', `${githubRepo(forge)}/pulls/${number}`);
    const state = pull.merged ? 'merged' : pull.state === 'open' ? 'open' : 'closed';
    return {
      now: {
        state,
        base: pull.base.ref,
        head: pull.head.sha,
        ...(state === 'open' ? await githubChecks(forge, access, pull.head.sha) : sumUp([])),
        conflicts: state === 'open' && pull.mergeable === false,
      },
      touched: pull.updated_at ?? '',
    };
  }
  const merge = await call<GitlabMerge>(forge, access, 'GET', `${gitlabProject(forge)}/merge_requests/${number}`);
  // `locked`: it is being merged now.
  const state = merge.state === 'merged' || merge.state === 'closed' ? merge.state : 'open';
  return {
    now: {
      state,
      base: merge.target_branch,
      head: merge.sha ?? '',
      ...(state === 'open' ? await gitlabChecks(forge, access, merge.head_pipeline) : sumUp([])),
      conflicts: state === 'open' && !!merge.has_conflicts,
    },
    touched: `${merge.updated_at ?? ''} ${merge.user_notes_count ?? ''}`,
  };
}

export interface RequestComment {
  id: string;
  author: string;
  at: string;
  /** `file:line`, on a comment to the code. */
  where?: string;
  text: string;
}

interface GithubUser {
  login: string;
}
interface GithubComment {
  id: number;
  user: GithubUser | null;
  body: string | null;
  created_at?: string;
  submitted_at?: string;
  path?: string;
  line?: number | null;
  original_line?: number | null;
}
interface GitlabNote {
  id: number;
  body: string;
  system: boolean;
  created_at: string;
  author: { id: number; username: string };
  resolvable?: boolean;
  resolved?: boolean;
  position?: { new_path?: string; old_path?: string; new_line?: number | null; old_line?: number | null };
}

/** The comments of people who may write to the repository: on a public one,
 *  anybody else can leave words that an agent would read. */
export async function readComments(forge: Forge, access: ForgeAccess, number: number): Promise<RequestComment[]> {
  const asked = new Map<string, Promise<boolean>>();
  const mayWrite = (who: string, ask: () => Promise<boolean>): Promise<boolean> => {
    if (!asked.has(who)) asked.set(who, ask().catch(() => false));
    return asked.get(who)!;
  };
  let found: (RequestComment & { writer: Promise<boolean> })[];
  if (forge.kind === 'github') {
    const repo = githubRepo(forge);
    const lists = await Promise.all(
      // One number may be in two of them.
      ([['c', `issues/${number}/comments`], ['l', `pulls/${number}/comments`], ['r', `pulls/${number}/reviews`]] as const).map(async ([kind, path]) =>
        (await callAll<GithubComment>(forge, access, `${repo}/${path}`)).map((c) => ({ ...c, kind })),
      ),
    );
    found = lists.flat().flatMap((c) => {
      const at = c.created_at ?? c.submitted_at;
      if (!c.user || !c.body?.trim() || !at) return [];
      const { login } = c.user;
      const line = c.line ?? c.original_line;
      return {
        id: `${c.kind}${c.id}`,
        author: login,
        at,
        ...(c.path ? { where: line ? `${c.path}:${line}` : c.path } : {}),
        text: c.body.trim(),
        writer: mayWrite(login, async () => {
          const { permission } = await call<{ permission: string }>(forge, access, 'GET', `${repo}/collaborators/${encodeURIComponent(login)}/permission`);
          return permission === 'admin' || permission === 'write';
        }),
      };
    });
  } else {
    const project = gitlabProject(forge);
    const threads = await callAll<{ notes: GitlabNote[] }>(forge, access, `${project}/merge_requests/${number}/discussions`);
    found = threads
      .flatMap((t) => t.notes)
      .filter((n) => !n.system && !(n.resolvable && n.resolved) && n.body.trim())
      .map((n) => {
        const file = n.position?.new_path ?? n.position?.old_path;
        const line = n.position?.new_line ?? n.position?.old_line;
        return {
          id: `n${n.id}`,
          author: n.author.username,
          at: n.created_at,
          ...(file ? { where: line ? `${file}:${line}` : file } : {}),
          text: n.body.trim(),
          // 30 is Developer, the first that can push.
          writer: mayWrite(String(n.author.id), async () => (await call<{ access_level: number }>(forge, access, 'GET', `${project}/members/all/${n.author.id}`)).access_level >= 30),
        };
      });
  }
  const trusted = await Promise.all(found.map((c) => c.writer));
  return found
    .filter((_, i) => trusted[i])
    .map(({ writer: _, ...c }) => c)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const MAX_LOGS = 5;
const MAX_LOG_CHARS = 8000;

/** The end of a job's log, up to its last error: what follows is cleaning up. */
export function logTail(log: string): string {
  const lines = log
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?(?:\d\d[OE][ +]?)?/, '').replace(/^.*\r/, ''))
    .filter((l) => !/^section_(start|end):/.test(l));
  const end = lines.reduce((last, l, i) => (l.startsWith('##[error]') || l.startsWith('ERROR: Job failed') ? i + 1 : last), 0);
  const text = (end ? lines.slice(0, end) : lines).join('\n').trim();
  return text.length > MAX_LOG_CHARS ? `[${text.length - MAX_LOG_CHARS} earlier characters left out]\n${text.slice(-MAX_LOG_CHARS)}` : text;
}

export interface FailedCheck {
  name: string;
  /** '' when there is nothing to read. */
  log: string;
}

/** What the failed checks of a commit say. */
export async function readFailures(forge: Forge, access: ForgeAccess, number: number, sha: string): Promise<FailedCheck[]> {
  const log = (path: string) => callText(forge, access, 'GET', path).then(logTail, () => '');
  const get = <T>(path: string) => call<T>(forge, access, 'GET', path).catch(() => null);
  if (forge.kind === 'gitlab') {
    const merge = await call<GitlabMerge>(forge, access, 'GET', `${gitlabProject(forge)}/merge_requests/${number}`);
    const pipeline = merge.head_pipeline;
    if (!pipeline) return [];
    const project = pipeline.project_id ? `projects/${pipeline.project_id}` : gitlabProject(forge);
    const jobs = (await get<{ id: number; name: string; allow_failure?: boolean }[]>(`${project}/pipelines/${pipeline.id}/jobs?scope[]=failed&per_page=100`)) ?? [];
    return Promise.all(
      jobs
        .filter((j) => !j.allow_failure)
        .slice(0, MAX_LOGS)
        .map(async (j) => ({ name: j.name, log: await log(`${project}/jobs/${j.id}/trace`) })),
    );
  }
  const repo = githubRepo(forge);
  type Run = GithubRun & { id: number; app?: { slug?: string } | null; output?: { title?: string | null; summary?: string | null; text?: string | null } };
  const failed = (r: GithubRun) => githubCheck(r)[0]?.state === 'failed';
  let runs = (await get<{ check_runs: Run[] }>(`${repo}/commits/${sha}/check-runs?per_page=100`))?.check_runs.filter(failed);
  if (!runs) {
    const flows = (await get<{ workflow_runs: Run[] }>(`${repo}/actions/runs?head_sha=${sha}&per_page=100`))?.workflow_runs.filter(failed) ?? [];
    const jobs = await Promise.all(flows.slice(0, MAX_LOGS).map((f) => get<{ jobs: Run[] }>(`${repo}/actions/runs/${f.id}/jobs?per_page=100`)));
    runs = jobs.flatMap((j) => j?.jobs.filter(failed) ?? []).map((j) => ({ ...j, app: { slug: 'github-actions' } }));
  }
  const old = (await get<{ statuses: { context: string; state: string; description?: string | null; target_url?: string | null }[] }>(`${repo}/commits/${sha}/status?per_page=100`))?.statuses ?? [];
  return Promise.all([
    ...runs.slice(0, MAX_LOGS).map(async (r) => ({
      name: r.name,
      // The check of an Actions job has the job's own id; other apps write what they have to say on it.
      log:
        (r.app?.slug === 'github-actions' && (await log(`${repo}/actions/jobs/${r.id}/logs`))) ||
        logTail([r.output?.title, r.output?.summary, r.output?.text].filter(Boolean).join('\n\n')),
    })),
    ...old
      .filter((s) => s.state === 'failure' || s.state === 'error')
      .slice(0, MAX_LOGS)
      .map(async (s) => ({ name: s.context, log: [s.description, s.target_url].filter(Boolean).join('\n') })),
  ]);
}
