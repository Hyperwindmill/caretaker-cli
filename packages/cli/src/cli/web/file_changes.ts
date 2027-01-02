// What has changed in a conversation's folder, by whoever: against the last
// commit, or against where its branch began. For the editor of the panel.

import { execFile } from 'node:child_process';
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { commandEnv } from '../../harness/tools/builtin/shell-env.js';
import { fileVersion } from '../../harness/tools/read_mark.js';
import { OutsideRootError, resolveToolEntry } from '../../harness/tools/sandbox.js';
import { CodedError } from '../../lib/coded.js';
import { git, isGitRepo } from '../../lib/task_git.js';
import { inFolder, MAX_EDIT_BYTES, textOf } from './chat_files.js';

const exec = promisify(execFile);

/** Git's own name for a tree with nothing in it: the base before the first commit. */
const EMPTY = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_FILES = 1000;
/** Nothing here may make a commit of the agent's wait, or fail. */
const QUIET = { GIT_OPTIONAL_LOCKS: '0' };

export interface FileChange {
  path: string;
  state: 'new' | 'changed' | 'deleted';
  /** Lines; absent for what is not text. */
  added?: number;
  removed?: number;
}

export interface Changes {
  /** The commit they are counted from. */
  base: string;
  files: FileChange[];
  /** There are others. */
  more?: true;
}

const headOf = (dir: string) => git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => EMPTY);

/** Null outside a repository. `from` is the folder the worktree was made from. */
export async function changesOf(dir: string, from?: string): Promise<Changes | null> {
  await inFolder(dir, '');
  if (!(await isGitRepo(dir))) return null;
  const head = await headOf(dir);
  const base = from ? await git(dir, ['merge-base', head, await headOf(from)]).catch(() => head) : head;
  const diff = (how: string) =>
    git(dir, ['diff', how, '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--relative', base, '--'], QUIET);
  const [states, counts, others] = await Promise.all([
    diff('--name-status'),
    diff('--numstat'),
    git(dir, ['ls-files', '-z', '--others', '--exclude-standard'], QUIET),
  ]);

  const files = new Map<string, FileChange>();
  const named = states.split('\0');
  for (let i = 0; i + 1 < named.length; i += 2) {
    const path = named[i + 1];
    files.set(path, { path, state: named[i] === 'A' ? 'new' : named[i] === 'D' ? 'deleted' : 'changed' });
  }
  for (const line of counts.split('\0')) {
    const [, added, removed, path] = /^(\d+)\t(\d+)\t([^]+)$/.exec(line) ?? [];
    const file = files.get(path);
    if (file) Object.assign(file, { added: Number(added), removed: Number(removed) });
  }
  const untracked: FileChange[] = [];
  for (const path of others.split('\0').filter(Boolean)) {
    // Taken out of the index only: it is in the commit, and on disk.
    const known = files.get(path);
    if (known) files.set(path, { path, state: 'changed' });
    else untracked.push({ path, state: 'new' });
  }
  const all = [...files.values(), ...untracked].sort((a, b) => a.path.localeCompare(b.path));
  const shown = all.slice(0, MAX_FILES);
  // Git does not count the lines of what it does not follow.
  await Promise.all(shown.filter((f) => untracked.includes(f)).slice(0, 200).map((f) => countLines(dir, f)));
  return { base, files: shown, ...(all.length > shown.length ? { more: true } : {}) };
}

async function countLines(dir: string, file: FileChange): Promise<void> {
  const abs = join(dir, file.path);
  const size = await stat(abs).then((s) => (s.isFile() ? s.size : Infinity), () => Infinity);
  if (size > MAX_EDIT_BYTES) return;
  const text = textOf(await readFile(abs).catch(() => new Uint8Array([0])));
  if (text === null) return;
  file.added = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  file.removed = 0;
}

function checkBase(base: string): void {
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new CodedError('error.fileGone');
}

const inBase = (dir: string, path: string, base: string) =>
  git(dir, ['cat-file', '-t', `${base}:./${path}`]).then((type) => type === 'blob', () => false);

/** The file as it was, null when it was not there. */
export async function before(dir: string, path: string, base: string): Promise<{ content: string | null; not?: 'text' | 'small' }> {
  checkBase(base);
  entryIn(dir, path);
  if (!(await inBase(dir, path, base))) return { content: null };
  // As a checkout would write it, line ends included.
  const { stdout } = await exec('git', ['cat-file', '--filters', `${base}:./${path}`], {
    cwd: dir,
    env: commandEnv(),
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (stdout.length > MAX_EDIT_BYTES) return { content: null, not: 'small' };
  const content = textOf(stdout);
  return content === null ? { content, not: 'text' } : { content };
}

function entryIn(dir: string, path: string): string {
  try {
    return resolveToolEntry({ workingDir: dir }, path);
  } catch (err) {
    if (err instanceof OutsideRootError) throw new CodedError('error.fileOutside');
    throw err;
  }
}

/** Puts a file back as it was in `base`: one that was not there is deleted. */
export async function discard(dir: string, path: string, base: string, seen: string | null): Promise<void> {
  checkBase(base);
  const abs = entryIn(dir, path);
  if (((await fileVersion(abs)) ?? null) !== seen) throw new CodedError('error.fileChanged');
  const head = await headOf(dir);
  const name = `./${path}`;
  if (await inBase(dir, path, base)) {
    // Against the last commit, out of the next one too; against the branch, a change like any other.
    await git(dir, ['--literal-pathspecs', 'restore', `--source=${base}`, ...(base === head ? ['--staged'] : []), '--worktree', '--', name]);
    return;
  }
  const info = await stat(abs).catch(() => null);
  if (info?.isDirectory()) throw new CodedError('error.fileGone');
  await rm(abs, { force: true });
  if (base === head || base === EMPTY) await git(dir, ['--literal-pathspecs', 'rm', '-q', '-f', '--cached', '--ignore-unmatch', '--', name]);
}
