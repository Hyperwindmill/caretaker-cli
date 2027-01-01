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
      { env: { ...commandEnv(), NO_COLOR: '1', GH_PROMPT_DISABLED: '1', ...env }, timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 },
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

async function call<T>(forge: Forge, access: ForgeAccess, method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const name = NAMES[forge.kind!];
  const refused = (why: string) => new CodedError('error.requestFailed', { service: name }, ` ${why.trim()}`);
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
  try {
    return JSON.parse(text) as T;
  } catch {
    throw refused('the answer is not JSON');
  }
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

/** How a request is going on its site. */
export async function readRequest(forge: Forge, access: ForgeAccess, number: number): Promise<RequestNow> {
  if (forge.kind === 'github') {
    const pull = await call<GithubPull>(forge, access, 'GET', `${githubRepo(forge)}/pulls/${number}`);
    const state = pull.merged ? 'merged' : pull.state === 'open' ? 'open' : 'closed';
    return {
      state,
      base: pull.base.ref,
      head: pull.head.sha,
      ...(state === 'open' ? await githubChecks(forge, access, pull.head.sha) : sumUp([])),
      conflicts: state === 'open' && pull.mergeable === false,
    };
  }
  const merge = await call<GitlabMerge>(forge, access, 'GET', `${gitlabProject(forge)}/merge_requests/${number}`);
  // `locked`: it is being merged now.
  const state = merge.state === 'merged' || merge.state === 'closed' ? merge.state : 'open';
  return {
    state,
    base: merge.target_branch,
    head: merge.sha ?? '',
    ...(state === 'open' ? await gitlabChecks(forge, access, merge.head_pipeline) : sumUp([])),
    conflicts: state === 'open' && !!merge.has_conflicts,
  };
}
