import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-merge-'));
process.env.CARETAKER_HOME = home;
import type { ProjectConfig } from '../types.js';
import { CodedError } from './coded.js';
import { mergeBranch, mergeConflicts, previewMerge } from './task_merge.js';

after(() => rmSync(home, { recursive: true, force: true }));
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
const commit = (dir: string, file: string, text: string) => {
  writeFileSync(join(dir, file), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', file);
};
let n = 0;
/** On `main`, with the branch `work` one commit ahead. */
function repo(dir = join(home, `r${++n}`)) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, 'a.txt', 'one\n');
  git(dir, 'checkout', '-q', '-b', 'work');
  commit(dir, 'b.txt', 'new\n');
  git(dir, 'checkout', '-q', 'main');
  return { dir, project: { id: 'p', name: 'P', workingDir: dir } as ProjectConfig };
}
const refused = (code: string) => (err: unknown) => err instanceof CodedError && err.by.code === `error.${code}`;

test('shows what would be merged, then merges it whole', async () => {
  const { dir, project } = repo();
  const seen = await previewMerge(project, 'work');
  assert.deepEqual({ ...seen, commit: '' }, { into: 'main', commit: '', commits: 1, files: 1, pushes: false });
  assert.deepEqual(await mergeConflicts(project, seen.commit), []);
  writeFileSync(join(dir, 'notes.txt'), 'untracked, not in the way');
  await mergeBranch(project, 'work', seen);
  assert.equal(readFileSync(join(dir, 'b.txt'), 'utf8'), 'new\n');
  assert.equal(git(dir, 'log', '-1', '--format=%P').split(' ').length, 2);
  assert.equal((await previewMerge(project, 'work')).commits, 0);
});

test('a conflict leaves everything as it was', async () => {
  const { dir, project } = repo();
  commit(dir, 'b.txt', 'other\n');
  const before = git(dir, 'rev-parse', 'HEAD');
  const seen = await previewMerge(project, 'work');
  assert.deepEqual(await mergeConflicts(project, seen.commit), ['b.txt']);
  await assert.rejects(mergeBranch(project, 'work', seen), (e) => refused('mergeConflicts')(e) && /b\.txt/.test((e as Error).message));
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test("a hook of the project that says no leaves everything as it was", async () => {
  const { dir, project } = repo();
  writeFileSync(join(dir, '.git/hooks/commit-msg'), '#!/bin/sh\necho not like this >&2\nexit 1\n', { mode: 0o755 });
  await assert.rejects(mergeBranch(project, 'work', await previewMerge(project, 'work')), (e) => refused('mergeFailed')(e) && /not like this/.test((e as Error).message));
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(existsSync(join(dir, 'b.txt')), false);
});

test('refuses over changes of the user, and what they did not see', async () => {
  const { dir, project } = repo();
  const seen = await previewMerge(project, 'work');
  writeFileSync(join(dir, 'a.txt'), 'mine\n');
  await assert.rejects(mergeBranch(project, 'work', seen), (e) => refused('mergeDirty')(e) && /: a\.txt$/.test((e as Error).message));
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'mine\n');
  git(dir, 'checkout', '-q', 'a.txt');

  git(dir, 'checkout', '-q', '-b', 'elsewhere');
  await assert.rejects(mergeBranch(project, 'work', seen), refused('mergeChanged'));
  git(dir, 'checkout', '-q', 'work');
  commit(dir, 'c.txt', 'later\n');
  git(dir, 'checkout', '-q', 'main');
  await assert.rejects(mergeBranch(project, 'work', seen), refused('mergeChanged'));
  git(dir, 'checkout', '-q', '--detach');
  await assert.rejects(previewMerge(project, 'work'), refused('mergeNoBranch'));
  await assert.rejects(previewMerge({ ...project, workingDir: join(home, 'nowhere') }, 'work'), refused('mergeNoRepo'));
});

test("caretaker's own clone is pushed, and a refused push undoes the merge", async () => {
  const origin = join(home, 'origin.git');
  git(home, 'init', '-q', '--bare', '-b', 'main', origin);
  const clone = join(home, 'repos', 'm');
  repo(clone);
  git(clone, 'remote', 'add', 'origin', origin);
  git(clone, 'push', '-q', '-u', 'origin', 'main', 'work');
  const project = { id: 'm', name: 'M', workingDir: '', repositoryUrl: origin } as ProjectConfig;
  const seen = await previewMerge(project, 'work');
  assert.equal(seen.pushes, true);

  const hook = join(origin, 'hooks/pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho protected branch >&2\nexit 1\n', { mode: 0o755 });
  const before = git(clone, 'rev-parse', 'HEAD');
  await assert.rejects(mergeBranch(project, 'work', seen), (e) => refused('mergePush')(e) && /protected branch/.test((e as Error).message));
  assert.equal(git(clone, 'rev-parse', 'HEAD'), before);
  rmSync(hook);

  // Someone else's commits on the two branches: main's are taken, the task's are not skipped.
  const other = join(home, 'other');
  git(home, 'clone', '-q', origin, other);
  commit(other, 'd.txt', 'theirs\n');
  git(other, 'push', '-q', 'origin', 'main');
  await mergeBranch(project, 'work', seen);
  assert.match(git(origin, 'ls-tree', '--name-only', 'main'), /b\.txt\nd\.txt/);

  git(other, 'checkout', '-q', 'work');
  commit(other, 'e.txt', 'theirs\n');
  git(other, 'push', '-q', 'origin', 'work');
  await assert.rejects(mergeBranch(project, 'work', seen), refused('mergeRemoteAhead'));
});
