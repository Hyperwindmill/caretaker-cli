import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-watch-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTask, getTaskById, runQuery, saveTask, type Task, type TaskMessage } from '../../store/db.js';
import { followRequests } from './request_watch.js';

let site: Record<string, unknown> = {};
const asked: string[] = [];
const server = createServer((req, res) => {
  asked.push(req.url!);
  const path = Object.keys(site).find((p) => req.url!.includes(p));
  res.writeHead(path ? 200 : 403).end(JSON.stringify(path ? site[path] : { message: 'no' }));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const web = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const dir = join(home, 'repo');
mkdirSync(dir);
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
git('init', '-q', '-b', 'main');
git('commit', '-q', '--allow-empty', '-m', 'one');
git('branch', 'work');
const commit = git('rev-parse', 'work');
const config = (kind: 'github' | 'gitlab') =>
  writeFileSync(
    join(home, 'caretaker.json'),
    JSON.stringify({ port: 1, providers: [], projects: [{ id: 'p', name: 'P', workingDir: dir, repositoryUrl: `${web}/o/r.git`, repositoryToken: 'tok', forge: kind }] }),
  );
const task = (service: 'github' | 'gitlab', more: Partial<Task> = {}) =>
  createTask({
    projectId: 'p', title: 'T', objective: '', checklist: [], status: 'done', blockedReason: null, noProgressCount: 0, maxNoProgress: 5, lockedAt: null,
    branch: 'work', request: { service, number: 5, url: `${web}/5`, base: 'main', commit }, ...more,
  } as Parameters<typeof createTask>[0]);
const now = async (t: Task) => (await getTaskById(t.id))!;
const pull = (more: object) => ({ number: 5, html_url: `${web}/5`, state: 'open', merged: false, mergeable: true, head: { sha: 'h1' }, base: { ref: 'main' }, ...more });
const run = (name: string, status: string, conclusion: string | null = null) => ({ name, status, conclusion });

test('reads the checks of a pull request until it is merged on the site', async () => {
  config('github');
  const t = await task('github');
  site = { '/pulls/5': pull({}), '/check-runs': { check_runs: [run('test', 'completed', 'failure'), run('lint', 'in_progress')] } };
  await followRequests();
  assert.deepEqual((await now(t)).request!.now, { state: 'open', base: 'main', head: 'h1', checks: 'running', failed: [], conflicts: false });

  site = {
    '/pulls/5': pull({ mergeable: false }),
    '/check-runs': { check_runs: [run('test', 'completed', 'failure'), run('lint', 'completed', 'skipped'), run('deploy', 'waiting')] },
    '/status': { statuses: [{ context: 'ci/old', state: 'error' }] },
  };
  await followRequests();
  let request = (await now(t)).request!.now!;
  assert.deepEqual([request.checks, request.failed, request.conflicts], ['failed', ['test', 'ci/old'], true]);

  // A token that may not read checks: what Actions ran, else nothing is known.
  site = { '/pulls/5': pull({}), '/actions/runs': { workflow_runs: [run('CI', 'completed', 'success')] } };
  await followRequests();
  assert.equal((await now(t)).request!.now!.checks, 'passed');
  site = { '/pulls/5': pull({}) };
  await followRequests();
  assert.equal((await now(t)).request!.now!.checks, 'unknown');

  site = { '/pulls/5': pull({ state: 'closed', merged: true, base: { ref: 'next' } }) };
  await followRequests();
  const merged = await now(t);
  // Its project has an address of its own, so its folder is brought up to date by caretaker.
  assert.deepEqual([merged.merged, merged.request!.base, merged.request!.now!.state], [{ into: 'next', commit }, 'next', 'merged']);
  const notes = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${t.id}'`)) as TaskMessage[];
  assert.deepEqual(notes.map((m) => m.code), ['task.merged']);

  asked.length = 0;
  await followRequests();
  assert.deepEqual(asked, []);
});

test('reads the pipeline of a merge request', async () => {
  config('gitlab');
  const t = await task('gitlab');
  const merge = { iid: 5, web_url: '', state: 'opened', sha: 'h1', target_branch: 'main', has_conflicts: false };
  site = {
    '/merge_requests/5': { ...merge, head_pipeline: { id: 9, project_id: 3, status: 'failed' } },
    '/projects/3/pipelines/9/jobs': [{ name: 'test' }, { name: 'audit', allow_failure: true }],
  };
  await followRequests();
  assert.deepEqual((await now(t)).request!.now, { state: 'open', base: 'main', head: 'h1', checks: 'failed', failed: ['test'], conflicts: false });
  site = { '/merge_requests/5': { ...merge, state: 'closed' } };
  await followRequests();
  assert.equal((await now(t)).request!.now!.state, 'closed');
  assert.equal((await now(t)).merged ?? null, null);
});

test('leaves a task at work alone, and a site that does not answer for longer', async () => {
  config('github');
  const busy = await task('github', { status: 'active' });
  site = {};
  asked.length = 0;
  await followRequests();
  assert.deepEqual(asked, []);

  await saveTask({ ...(await now(busy)), status: 'done', lockedAt: null });
  const start = Date.now();
  await followRequests(start);
  await followRequests(start + 60_000);
  assert.equal(asked.length, 1);
  site = { '/pulls/5': pull({ state: 'closed', merged: true }) };
  // Work the site has not seen is not merged.
  git('commit', '-q', '--allow-empty', '-m', 'two');
  git('branch', '-f', 'work', 'main');
  await followRequests(start + 120_001);
  const after = await now(busy);
  assert.deepEqual([after.request!.now!.state, after.merged ?? null], ['merged', null]);
});
