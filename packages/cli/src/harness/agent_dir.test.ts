import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { reachableAgentDir } from './agent_dir.js';
import { mainCheckout } from '../lib/task_git.js';
import { readFileTool } from './tools/builtin/read_file.js';
import { writeTool } from './tools/builtin/write.js';
import { deleteTool } from './tools/builtin/delete.js';
import { moveTool } from './tools/builtin/move.js';
import { globTool } from './tools/builtin/glob.js';
import { grepTool } from './tools/builtin/grep.js';
import type { ToolContext } from './tools/types.js';

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ct-agentdir-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const [project, home, other] = ['project', 'home', 'other'].map((n) => path.join(root, n));
  for (const d of [project, home, other]) await mkdir(d);
  await writeFile(path.join(home, 'me.md'), 'kind and precise\n');
  await writeFile(path.join(other, 'secret.md'), 'no\n');
  const ctx: ToolContext = {
    signal: new AbortController().signal,
    workingDir: project,
    agentDir: await reachableAgentDir(home, project),
    readPaths: new Set(),
  };
  return { root, project, home, other, ctx };
}

test('the file tools reach the agent folder by absolute path, and nothing else outside', async (t) => {
  const { project, home, other, ctx } = await setup(t);
  assert.match((await readFileTool.execute({ path: path.join(home, 'me.md') }, ctx)).content, /kind and precise/);
  assert.match((await globTool.execute({ pattern: '*.md', path: home }, ctx)).content, /me\.md/);
  assert.match((await grepTool.execute({ pattern: 'precise', path: home }, ctx)).content, /me\.md:1/);
  await writeTool.execute({ path: path.join(home, 'notes.md'), content: 'x' }, ctx);
  assert.equal(await readFile(path.join(home, 'notes.md'), 'utf8'), 'x');
  await moveTool.execute({ from: path.join(home, 'notes.md'), to: 'notes.md' }, ctx);
  assert.equal(await readFile(path.join(project, 'notes.md'), 'utf8'), 'x');

  assert.match((await readFileTool.execute({ path: path.join(other, 'secret.md') }, ctx)).content, /outside the working directory/);
  // A relative path is the working directory's, however it gets to the other folder.
  assert.match((await readFileTool.execute({ path: '../home/me.md' }, ctx)).content, /outside the working directory/);
  assert.match((await readFileTool.execute({ path: path.join(home, '../other/secret.md') }, ctx)).content, /outside/);
});

test('the agent folder itself is neither deleted nor moved', async (t) => {
  const { home, ctx } = await setup(t);
  await rm(path.join(home, 'me.md'));
  assert.match((await deleteTool.execute({ path: home }, ctx)).content, /refusing/);
  assert.match((await moveTool.execute({ from: home, to: 'here' }, ctx)).content, /refusing/);
});

test('reachableAgentDir: none, missing, relative or the working directory itself', async (t) => {
  const { root, project, home } = await setup(t);
  for (const dir of [undefined, ' ', 'home', path.join(root, 'missing'), path.join(home, 'me.md'), `${project}/`]) {
    assert.equal(await reachableAgentDir(dir, project), undefined, String(dir));
  }
});

test('reachableAgentDir: out of reach when it overlaps the guarded directory, links followed', async (t) => {
  const { root, project, home, other } = await setup(t);
  const link = path.join(root, 'link');
  await symlink(other, link);
  await mkdir(path.join(other, 'agents'));
  for (const dir of [other, path.join(other, 'agents'), root, link]) {
    assert.equal(await reachableAgentDir(dir, project, other), undefined, dir);
  }
  assert.equal(await reachableAgentDir(home, project, other), home);
  await mkdir(path.join(root, 'other-notes'));
  assert.equal(await reachableAgentDir(path.join(root, 'other-notes'), project, other), path.join(root, 'other-notes'));
});

test('mainCheckout: the repository a worktree was made from', async (t) => {
  const { root, other, home } = await setup(t);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  const wt = path.join(root, 'wt');
  git('worktree', 'add', '-q', wt, '-b', 'b');
  assert.equal(await reachableAgentDir(other, wt, await mainCheckout(wt)), undefined);
  assert.equal(await mainCheckout(home), undefined);
});
