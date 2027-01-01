// The work of a finished task into the project's own checkout, when the user
// says so. A merge commit, whole or not at all: whatever goes wrong leaves the
// checkout as it was.

import { CodedError } from './coded.js';
import { git, hasGitIdentity, isAncestor, isGitRepo, managedRepoDir, projectWorkingDir, pushBranch, syncProjectRepo } from './task_git.js';
import type { ProjectConfig } from '../types.js';

/** What the user says yes to. */
export interface MergeTarget {
  /** The branch the project's checkout is on. */
  into: string;
  /** Where the task's branch is. */
  commit: string;
}

export interface MergePreview extends MergeTarget {
  /** 0 when `into` has them all already. */
  commits: number;
  files: number;
  /** Only a clone of caretaker's own is pushed: in the user's checkout that is theirs to do. */
  pushes: boolean;
}

const MAX_NAMED = 8;
const named = (files: string[]): string =>
  files.slice(0, MAX_NAMED).join(', ') + (files.length > MAX_NAMED ? `, … (${files.length})` : '');
const lines = (out: string): string[] => out.split('\n').filter(Boolean);

/** HEAD's branch; an unfinished rebase has none. */
async function currentBranch(dir: string): Promise<string> {
  if (!dir || !(await isGitRepo(dir))) throw new CodedError('error.mergeNoRepo');
  return git(dir, ['symbolic-ref', '--short', 'HEAD']).catch(() => {
    throw new CodedError('error.mergeNoBranch');
  });
}

const tip = (dir: string, branch: string): Promise<string> =>
  git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).catch(() => {
    throw new CodedError('error.mergeBranchGone', { branch });
  });

export async function previewMerge(project: ProjectConfig, branch: string): Promise<MergePreview> {
  const dir = projectWorkingDir(project);
  const into = await currentBranch(dir);
  const commit = await tip(dir, branch);
  const range = `${await git(dir, ['merge-base', 'HEAD', commit])}..${commit}`;
  return {
    into,
    commit,
    commits: Number(await git(dir, ['rev-list', '--count', range])),
    files: lines(await git(dir, ['diff', '--name-only', range])).length,
    pushes: !!managedRepoDir(project),
  };
}

/** The files that would conflict, without touching the checkout. None found
 *  with a git older than 2.38, which cannot tell: merging will. */
export async function mergeConflicts(project: ProjectConfig, commit: string): Promise<string[]> {
  try {
    await git(projectWorkingDir(project), ['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', commit]);
    return [];
  } catch (err) {
    const { code, stdout } = err as { code?: unknown; stdout?: string };
    return code === 1 ? lines(stdout ?? '').slice(1) : [];
  }
}

/** Refuses when things are no longer as the user saw them. */
export async function mergeBranch(project: ProjectConfig, branch: string, seen: MergeTarget): Promise<void> {
  const dir = projectWorkingDir(project);
  const managed = !!managedRepoDir(project);
  const into = await currentBranch(dir);
  if (managed) {
    try {
      for await (const _ of syncProjectRepo(project));
    } catch (err) {
      throw new CodedError('error.mergeSync', undefined, ` ${err instanceof Error ? err.message : err}`);
    }
    const remote = `refs/remotes/origin/${branch}`;
    const there = await git(dir, ['rev-parse', '--verify', '--quiet', remote]).catch(() => '');
    if (there && !(await isAncestor(dir, there, seen.commit))) throw new CodedError('error.mergeRemoteAhead', { branch });
  }
  if (into !== seen.into || (await tip(dir, branch)) !== seen.commit) throw new CodedError('error.mergeChanged');
  // With nothing of the user's in the way, undoing it loses nothing.
  const dirty = lines(await git(dir, ['status', '--porcelain', '--untracked-files=no']));
  if (dirty.length > 0) throw new CodedError('error.mergeDirty', undefined, ` ${named(dirty.map((l) => l.trim().replace(/^\S+\s+/, '')))}`);

  const before = await git(dir, ['rev-parse', 'HEAD']);
  const identity = (await hasGitIdentity(dir)) ? [] : ['-c', 'user.name=Caretaker', '-c', 'user.email=caretaker@localhost'];
  try {
    // The project's own hooks run: this commit is the user's.
    await git(dir, [...identity, 'merge', '--no-ff', '--no-edit', branch]);
  } catch (err) {
    const conflicts = lines(await git(dir, ['diff', '--name-only', '--diff-filter=U']).catch(() => ''));
    await git(dir, ['merge', '--abort']).catch(() => {}); // it may not have begun
    if (conflicts.length > 0) throw new CodedError('error.mergeConflicts', { into }, ` ${named(conflicts)}`);
    const { stderr, stdout, message } = err as { stderr?: string; stdout?: string; message?: string };
    throw new CodedError('error.mergeFailed', undefined, ` ${(stderr || stdout || message || String(err)).trim().slice(-2000)}`);
  }
  if (!managed) return;
  try {
    await pushBranch(dir, into, { url: project.repositoryUrl!.trim(), token: project.repositoryToken });
  } catch (err) {
    await git(dir, ['reset', '--keep', before]);
    throw new CodedError('error.mergePush', { into }, ` ${err instanceof Error ? err.message : err}`);
  }
}
