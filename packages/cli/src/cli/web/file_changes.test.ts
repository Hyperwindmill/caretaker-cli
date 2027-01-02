import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ct-changes-')));
process.env.CARETAKER_HOME = join(root, 'home');

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileVersion } from '../../harness/tools/read_mark.js';
import { CodedError } from '../../lib/coded.js';
import { before, changesOf, discard } from './file_changes.js';

after(() => rmSync(root, { recursive: true, force: true }));

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
let n = 0;
/** A repository whose folder in use is below its root. */
function repo(files: Record<string, string>) {
  const top = join(root, `r${++n}`);
  const dir = join(top, 'app');
  mkdirSync(dir, { recursive: true });
  git(top, 'init', '-q');
  const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
  for (const [name, text] of Object.entries(files)) put(name, text);
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'x');
  return { top, dir, put, text: (name: string) => readFileSync(join(dir, name), 'utf8') };
}
const seen = async (dir: string, name: string) => (await fileVersion(join(dir, name))) ?? null;

test('what is not in a commit, staged or not, with its lines', async () => {
  const r = repo({ 'a.txt': '1\n2\n', 'gone.txt': 'x\n', 'kept.txt': 'x\n', 'out.txt': 'x\n', 'bin': 'a\0' });
  r.put('a.txt', '1\n3\n4\n');
  r.put('a [1] è.txt', 'n\nn');
  r.put('bin', 'b\0');
  rmSync(join(r.dir, 'gone.txt'));
  r.put('staged.txt', 's\n');
  git(r.dir, 'add', 'staged.txt');
  git(r.dir, 'rm', '-q', '--cached', 'out.txt');
  writeFileSync(join(r.top, 'above.txt'), 'not of this folder');
  const found = (await changesOf(r.dir))!;
  assert.equal(found.base, git(r.dir, 'rev-parse', 'HEAD'));
  const by = Object.fromEntries(found.files.map(({ path, ...rest }) => [path, rest]));
  assert.deepEqual(by, {
    'a.txt': { state: 'changed', added: 2, removed: 1 },
    'a [1] è.txt': { state: 'new', added: 2, removed: 0 },
    bin: { state: 'changed' },
    'gone.txt': { state: 'deleted', added: 0, removed: 1 },
    'out.txt': { state: 'changed' },
    'staged.txt': { state: 'new', added: 1, removed: 0 },
  });
});

test('outside a repository there are none, and before the first commit all is new', async () => {
  const plain = join(root, 'plain');
  mkdirSync(plain);
  assert.equal(await changesOf(plain), null);
  git(plain, 'init', '-q');
  writeFileSync(join(plain, 'a'), 'a\n');
  git(plain, 'add', 'a');
  const found = (await changesOf(plain))!;
  assert.deepEqual(found.files, [{ path: 'a', state: 'new', added: 1, removed: 0 }]);
  await discard(plain, 'a', found.base, await seen(plain, 'a'));
  assert.deepEqual([(await changesOf(plain))!.files, existsSync(join(plain, 'a'))], [[], false]);
});

test('the whole branch counts its commits, not those the other folder made since', async () => {
  const r = repo({ 'a.txt': '1\n' });
  const tree = join(root, 'tree');
  git(r.top, 'worktree', 'add', '-q', '-b', 'work', tree);
  const dir = join(tree, 'app');
  writeFileSync(join(dir, 'a.txt'), '2\n');
  git(dir, 'commit', '-qam', 'mine');
  writeFileSync(join(dir, 'b.txt'), 'b\n');
  r.put('other.txt', 'x');
  git(r.top, 'add', '-A');
  git(r.top, 'commit', '-qm', 'theirs');
  assert.deepEqual((await changesOf(dir))!.files.map((f) => f.path), ['b.txt']);
  const all = (await changesOf(dir, r.dir))!;
  assert.deepEqual(all.files.map((f) => f.path), ['a.txt', 'b.txt']);
  assert.equal((await before(dir, 'a.txt', all.base)).content, '1\n');
  await discard(dir, 'a.txt', all.base, await seen(dir, 'a.txt'));
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '1\n');
});

test('a file put back is as it was, out of the next commit too', async () => {
  const r = repo({ 'a*.txt': '1\n', 'ab.txt': '1\n', 'gone.txt': 'x\n' });
  const { base } = (await changesOf(r.dir))!;
  r.put('a*.txt', '2\n');
  r.put('ab.txt', '2\n');
  r.put('new.txt', 'n');
  rmSync(join(r.dir, 'gone.txt'));
  git(r.dir, 'add', '-A');
  for (const name of ['a*.txt', 'gone.txt', 'new.txt']) await discard(r.dir, name, base, await seen(r.dir, name));
  // Its name is not a pattern.
  assert.deepEqual((await changesOf(r.dir))!.files.map((f) => f.path), ['ab.txt']);
  assert.deepEqual([r.text('a*.txt'), r.text('gone.txt'), existsSync(join(r.dir, 'new.txt'))], ['1\n', 'x\n', false]);
});

test('a file changed since it was looked at is not touched, nor one outside', async () => {
  const r = repo({ 'a.txt': '1\n' });
  const { base } = (await changesOf(r.dir))!;
  r.put('a.txt', '2\n');
  const code = (by: string) => (err: unknown) => err instanceof CodedError && err.by.code === by;
  await assert.rejects(discard(r.dir, 'a.txt', base, '1:1'), code('error.fileChanged'));
  await assert.rejects(discard(r.dir, 'a.txt', base, null), code('error.fileChanged'));
  await assert.rejects(discard(r.dir, '../x', base, null), code('error.fileOutside'));
  await assert.rejects(discard(r.dir, 'a.txt', '--all', null));
  assert.equal(r.text('a.txt'), '2\n');
});

test('the earlier content comes with the line ends of a checkout', async () => {
  const r = repo({ '.gitattributes': '*.txt text eol=crlf\n', 'a.txt': '1\r\n' });
  const { base } = (await changesOf(r.dir))!;
  assert.deepEqual(await before(r.dir, 'a.txt', base), { content: '1\r\n' });
  assert.deepEqual(await before(r.dir, 'none', base), { content: null });
});
