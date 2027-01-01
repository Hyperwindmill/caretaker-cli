// The pull request (on GitLab a merge request) of a finished task's branch, when
// the user says so. Only that branch is pushed, and only what the user saw.

import { CodedError } from './coded.js';
import { createRequest, defaultBranch, forgeAccess, openRequestOf, projectForge, readRequest, type Forge, type ForgeAccess, type ForgeRequest } from './forge.js';
import { git, isGitRepo, projectWorkingDir, pushCommit } from './task_git.js';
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

/** Pushes the branch and opens the request; one that is open already gets the
 *  new commits and keeps its words. */
export async function openRequest(project: ProjectConfig, branch: string, seen: RequestTarget, text: RequestText): Promise<ForgeRequest> {
  const dir = projectWorkingDir(project);
  const at = dir && (await isGitRepo(dir)) ? await reach(project) : null;
  if (!at) throw new CodedError('error.requestNoRemote');
  if ((await ok(dir, `refs/heads/${branch}`)) !== seen.commit) throw new CodedError('error.mergeChanged');
  const { forge, access } = at;
  try {
    const url = project.repositoryUrl?.trim();
    await pushCommit(dir, seen.commit, branch, {
      url: url || 'origin',
      token: url ? project.repositoryToken : null,
      // After the user's own way to sign in, which git tries first.
      helper: access.by === 'token' ? undefined : `!${access.by} auth git-credential`,
    });
  } catch (err) {
    throw new CodedError('error.requestPush', { branch }, ` ${err instanceof Error ? err.message : err}`);
  }
  return (await openRequestOf(forge, access, branch)) ?? createRequest(forge, access, { branch, base: seen.base, ...text });
}

/** How it is going on its site. */
export async function requestNow(project: ProjectConfig, number: number): Promise<RequestNow> {
  const at = await reach(project);
  if (!at) throw new CodedError('error.requestNoRemote');
  return readRequest(at.forge, at.access, number);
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
