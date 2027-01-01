import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deleteTool } from './builtin/delete.js';
import { editTool } from './builtin/edit.js';
import { globTool } from './builtin/glob.js';
import { grepTool } from './builtin/grep.js';
import { moveTool } from './builtin/move.js';
import { readFileTool } from './builtin/read_file.js';
import { writeTool } from './builtin/write.js';

const LINK = /leads outside the working directory .* through a symbolic link/;

/** A working directory, a folder outside it with a secret, and links to both. */
async function setup() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'ct-sb-')));
  const work = join(base, 'work');
  const out = join(base, 'out');
  await mkdir(join(work, 'sub'), { recursive: true });
  await mkdir(out);
  await writeFile(join(work, 'sub', 'a.txt'), 'needle inside');
  await writeFile(join(out, 'secret.txt'), 'needle secret');
  await symlink(out, join(work, 'outdir'), 'junction');
  await symlink(join(out, 'secret.txt'), join(work, 'outfile'));
  await symlink(join(out, 'new.txt'), join(work, 'dangling'));
  await symlink(join(work, 'sub'), join(work, 'indir'), 'junction');
  const ctx = (workingDir = work, agentDir?: string) => ({
    signal: new AbortController().signal,
    workingDir,
    agentDir,
    readPaths: new Set<string>(),
  });
  return { base, work, out, ctx };
}

test('links that lead outside are refused for reading and writing', async () => {
  const { out, ctx } = await setup();
  const c = ctx();
  for (const path of ['outfile', 'outdir/secret.txt']) {
    assert.match((await readFileTool.execute({ path }, c)).content, LINK);
    assert.match((await editTool.execute({ path, oldString: 'needle', newString: 'x' }, c)).content, LINK);
    assert.match((await writeTool.execute({ path, content: 'x' }, c)).content, LINK);
  }
  // Neither what is not there yet, nor the target of a link to nothing.
  for (const path of ['outdir/new.txt', 'outdir/deep/new.txt', 'dangling']) {
    assert.match((await writeTool.execute({ path, content: 'x' }, c)).content, LINK);
  }
  assert.equal(await readFile(join(out, 'secret.txt'), 'utf-8'), 'needle secret');
  assert.ok(!existsSync(join(out, 'new.txt')) && !existsSync(join(out, 'deep')));
});

test('links that stay inside work, and so does a working directory that is a link', async () => {
  const { base, work, ctx } = await setup();
  assert.match((await readFileTool.execute({ path: 'indir/a.txt' }, ctx())).content, /needle inside/);
  assert.match((await writeTool.execute({ path: 'indir/b.txt', content: 'x' }, ctx())).content, /^Wrote/);
  await symlink(work, join(base, 'alias'), 'junction');
  const c = ctx(join(base, 'alias'));
  assert.match((await readFileTool.execute({ path: 'sub/a.txt' }, c)).content, /needle inside/);
  assert.match((await writeTool.execute({ path: 'new/deep.txt', content: 'x' }, c)).content, /^Wrote/);
  assert.match((await readFileTool.execute({ path: 'outfile' }, c)).content, LINK);
});

test("a link from the working directory to the agent's folder is allowed", async () => {
  const { out, ctx, work } = await setup();
  assert.match((await readFileTool.execute({ path: 'outfile' }, ctx(work, out))).content, /needle secret/);
});

test('links in a circle are refused', async () => {
  const { work, ctx } = await setup();
  await symlink(join(work, 'two'), join(work, 'one'));
  await symlink(join(work, 'one'), join(work, 'two'));
  assert.match((await readFileTool.execute({ path: 'one' }, ctx())).content, LINK);
  assert.match((await writeTool.execute({ path: 'one/x', content: 'x' }, ctx())).content, LINK);
});

test('glob and grep leave out what is outside, reached by a link or by the pattern', async () => {
  const { out, ctx } = await setup();
  const found = (await globTool.execute({ pattern: '**/*' }, ctx())).content;
  assert.match(found, /sub\/a\.txt/);
  assert.match(found, /indir\/a\.txt/);
  assert.doesNotMatch(found, /secret|outfile/);
  const hits = (await grepTool.execute({ pattern: 'needle' }, ctx())).content;
  assert.match(hits, /sub\/a\.txt:1:needle inside/);
  assert.doesNotMatch(hits, /secret/);
  for (const pattern of ['../out/*', `${out.replaceAll('\\', '/')}/*`]) {
    assert.equal((await globTool.execute({ pattern }, ctx())).content, '');
    assert.equal((await grepTool.execute({ pattern: 'needle', glob: pattern }, ctx())).content, '');
  }
  assert.match((await globTool.execute({ pattern: '*', path: 'outdir' }, ctx())).content, LINK);
});

test('delete and move act on the link itself, never beyond it', async () => {
  const { out, work, ctx } = await setup();
  const c = ctx();
  assert.match((await deleteTool.execute({ path: 'outdir/secret.txt' }, c)).content, LINK);
  assert.match((await moveTool.execute({ from: 'outdir/secret.txt', to: 'mine.txt' }, c)).content, LINK);
  assert.match((await moveTool.execute({ from: 'sub/a.txt', to: 'outdir/a.txt' }, c)).content, LINK);
  assert.match((await moveTool.execute({ from: 'outfile', to: 'renamed' }, c)).content, /^Moved/);
  assert.ok((await lstat(join(work, 'renamed'))).isSymbolicLink());
  assert.match((await deleteTool.execute({ path: 'renamed' }, c)).content, /^Deleted/);
  assert.ok(existsSync(join(out, 'secret.txt')));
});
