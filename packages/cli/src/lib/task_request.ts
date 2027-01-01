// The pull request (on GitLab a merge request) of a finished task's branch, when
// the user says so. Only that branch is pushed, and only what the user saw.

import { CodedError } from './coded.js';
import { cliEnv, createRequest, defaultBranch, forgeAccess, openRequestOf, projectForge, readComments, readFailures, readRequest, type Forge, type ForgeAccess, type ForgeRequest, type RequestComment } from './forge.js';
import { fetchRequest, git, isGitRepo, projectWorkingDir, pushCommit, type RequestRemote } from './task_git.js';
import type { ForgeKind, ProjectConfig, RequestNow } from '../types.js';

export interface RequestTarget {
  /** The branch it asks to go into. */
  base: string;
  /** Where the task's branch is. */
  commit: string;
}

export interface RequestPreview extends RequestTarget {
  service: ForgeKind;
  host: string;
  /** 0 when `base` has them all already. */
  commits: number;
}

export interface RequestText {
  title: string;
  body: string;
}

const ok = (dir: string, ref: string): Promise<string> => git(dir, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '');

async function reach(project: ProjectConfig): Promise<{ forge: Forge; access: ForgeAccess } | null> {
  const forge = await projectForge(project);
  if (!forge) return null;
  if (!forge.kind) throw new CodedError('error.requestNoService', { host: forge.host });
  const access = await forgeAccess(project, forge);
  if (!access) throw new CodedError('error.requestNoAccess', { host: forge.host, command: forge.kind === 'github' ? 'gh auth login' : 'glab auth login' });
  return { forge, access };
}

/** The branch the project's checkout is on, if the remote has it: the task
 *  started from there. Else the remote's own default. */
async function baseOf(dir: string, branch: string, forge: Forge, access: ForgeAccess): Promise<string> {
  const into = await git(dir, ['symbolic-ref', '--short', 'HEAD']).catch(() => '');
  if (into && into !== branch && (await ok(dir, `refs/remotes/origin/${into}`))) return into;
  const head = await git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '');
  return head.replace(/^origin\//, '') || defaultBranch(forge, access);
}

/** Null when the project has no remote where one could be opened. */
export async function previewRequest(project: ProjectConfig, branch: string): Promise<RequestPreview | null> {
  const dir = projectWorkingDir(project);
  if (!dir || !(await isGitRepo(dir))) return null;
  const at = await reach(project);
  if (!at) return null;
  const commit = await ok(dir, `refs/heads/${branch}`);
  if (!commit) throw new CodedError('error.mergeBranchGone', { branch });
  const base = await baseOf(dir, branch, at.forge, at.access);
  const from = (await ok(dir, `refs/remotes/origin/${base}`)) || (await ok(dir, `refs/heads/${base}`));
  return {
    service: at.forge.kind!,
    host: at.forge.host,
    base,
    commit,
    commits: from ? Number(await git(dir, ['rev-list', '--count', `${from}..${commit}`])) : 1,
  };
}

/** Where git goes for it, and who signs in. */
function remoteOf(project: ProjectConfig, access: ForgeAccess): RequestRemote {
  const url = project.repositoryUrl?.trim();
  return {
    url: url || 'origin',
    token: url ? project.repositoryToken : null,
    // After the user's own way to sign in, which git tries first.
    ...(access.by === 'token' ? {} : { helper: `!${access.by} auth git-credential`, env: cliEnv() }),
  };
}

async function push(project: ProjectConfig, access: ForgeAccess, commit: string, branch: string): Promise<void> {
  try {
    await pushCommit(projectWorkingDir(project), commit, branch, remoteOf(project, access));
  } catch (err) {
    throw new CodedError('error.requestPush', { branch }, ` ${err instanceof Error ? err.message : err}`);
  }
}

/** Pushes the branch and opens the request; one that is open already gets the
 *  new commits and keeps its words. */
export async function openRequest(project: ProjectConfig, branch: string, seen: RequestTarget, text: RequestText): Promise<ForgeRequest> {
  const dir = projectWorkingDir(project);
  const at = dir && (await isGitRepo(dir)) ? await reach(project) : null;
  if (!at) throw new CodedError('error.requestNoRemote');
  if ((await ok(dir, `refs/heads/${branch}`)) !== seen.commit) throw new CodedError('error.mergeChanged');
  const { forge, access } = at;
  await push(project, access, seen.commit, branch);
  return (await openRequestOf(forge, access, branch)) ?? createRequest(forge, access, { branch, base: seen.base, ...text });
}

async function reached(project: ProjectConfig): Promise<{ forge: Forge; access: ForgeAccess }> {
  const at = await reach(project);
  if (!at) throw new CodedError('error.requestNoRemote');
  return at;
}

/** The comments of the requests, as they were when something last happened there. */
const comments = new Map<string, { touched: string; list: RequestComment[] }>();

/** How it is going on its site. `sent`: the comments its task knows already. */
export async function requestNow(project: ProjectConfig, number: number, sent: readonly string[] = []): Promise<RequestNow> {
  const { forge, access } = await reached(project);
  const { now, touched } = await readRequest(forge, access, number);
  if (now.state !== 'open') return now;
  const key = `${forge.web}/${forge.repo} ${number}`;
  let known = comments.get(key);
  if (known?.touched !== touched) {
    // Without them the rest is still worth knowing: they are asked for again the next time.
    const list = await readComments(forge, access, number).catch(() => null);
    if (list) comments.set(key, (known = { touched, list }));
  }
  const unsent = (known?.list ?? []).filter((c) => !sent.includes(c.id)).map((c) => c.id);
  return { ...now, ...(unsent.length > 0 ? { comments: unsent } : {}) };
}

/** New commits for a request that is open. */
export async function sendCommits(project: ProjectConfig, branch: string, commit: string): Promise<void> {
  const { access } = await reached(project);
  await push(project, access, commit, branch);
}

/** What the message that holds it in a task's thread is known by (`TaskMessage.code`). */
export const FEEDBACK = 'requestFeedback';

export interface RequestFeedback {
  /** For whoever works on it; '' when there is nothing. */
  text: string;
  now: RequestNow;
  /** The ids of the comments in it. */
  comments: string[];
}

const MAX_COMMENT = 4000;
const fence = (text: string): string => {
  const ticks = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}\n${text}\n${ticks}`;
};

/** What a request got back, read now: failed checks with the end of their logs,
 *  conflicts, and the comments its task was not sent. */
export async function requestFeedback(project: ProjectConfig, number: number, sent: readonly string[] = []): Promise<RequestFeedback> {
  const { forge, access } = await reached(project);
  const { now } = await readRequest(forge, access, number);
  if (now.state !== 'open') return { text: '', now, comments: [] };
  const [failures, all] = await Promise.all([now.checks === 'failed' ? readFailures(forge, access, number, now.head) : [], readComments(forge, access, number).catch(() => [])]);
  const fresh = all.filter((c) => !sent.includes(c.id));
  const parts = [
    now.checks === 'failed' && `## Failed checks\n\n${failures.map((f) => `### ${f.name}\n\n${f.log ? fence(f.log) : 'Its log cannot be read.'}`).join('\n\n') || now.failed.join(', ')}`,
    now.conflicts && `## Conflicts\n\nIt conflicts with \`${now.base}\`. Merge \`origin/${now.base}\`, which caretaker has just fetched, into the task's branch and solve them.`,
    fresh.length > 0 &&
      `## Comments\n\n${fresh
        .map((c) => `**${c.author}**${c.where ? ` on \`${c.where}\`` : ''}, ${c.at}:\n${(c.text.length > MAX_COMMENT ? `${c.text.slice(0, MAX_COMMENT)} [cut]` : c.text).replace(/^/gm, '> ')}`)
        .join('\n\n')}`,
  ].filter(Boolean);
  return { text: parts.join('\n\n'), now, comments: fresh.map((c) => c.id) };
}

/** Before its task works on it again: what others pushed to either branch. */
export async function refreshRequest(project: ProjectConfig, branch: string, base: string): Promise<void> {
  const { access } = await reached(project);
  await fetchRequest(projectWorkingDir(project), branch, base, remoteOf(project, access));
}

/** The commit a task's branch is at, '' when it is gone. */
export const branchCommit = (project: ProjectConfig, branch: string): Promise<string> => ok(projectWorkingDir(project), `refs/heads/${branch}`);

const TEMPLATES: Record<ForgeKind, RegExp> = {
  github: /^(?:(?:\.github|docs)\/)?pull_request_template\.(?:md|txt)$/i,
  gitlab: /^\.gitlab\/merge_request_templates\/default\.md$/i,
};

/** What the repository asks to be written in one, '' when it says nothing. */
export async function requestTemplate(project: ProjectConfig, branch: string, service: ForgeKind): Promise<string> {
  try {
    const dir = projectWorkingDir(project);
    const files = (await git(dir, ['ls-tree', '-r', '--name-only', '--full-tree', `refs/heads/${branch}`])).split('\n').filter((f) => TEMPLATES[service].test(f));
    // GitHub's own order: .github, the top, docs.
    const rank = (f: string) => (f.startsWith('.github/') ? 0 : f.includes('/') ? 2 : 1);
    const [file] = files.sort((a, b) => rank(a) - rank(b));
    return file ? await git(dir, ['show', `refs/heads/${branch}:${file}`]) : '';
  } catch {
    return '';
  }
}
