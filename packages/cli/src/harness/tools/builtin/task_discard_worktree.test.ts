import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ToolContext } from '../types.js';

const exec = promisify(execFile);
const g = (cwd: string, args: string[]) => exec('git', args, { cwd });

// File-scope CARETAKER_HOME isolation (mutate at file scope, never inside describe).
process.env.CARETAKER_HOME = await mkdtemp(join(tmpdir(), 'ct-discard-home-'));

const { createTask, getTaskById, saveTask, runQuery } = await import('../../../store/db.js');
const { saveConfig } = await import('../../../store/json.js');
const { ensureWorktree } = await import('../../../lib/task_git.js');
const { taskDiscardWorktreeTool, taskDeleteTool } = await import('./task_tools.js');

function ctx(): ToolContext {
  return {
    signal: new AbortController().signal,
    workingDir: '/work',
    readPaths: new Set(),
  };
}

test('task_discard_worktree errors when the task has no worktree', async () => {
  // Task 999 does not exist -> "not found".
  const res = await taskDiscardWorktreeTool.execute({ task_id: 999 }, ctx());
  const parsed = JSON.parse(res.content);
  assert.equal(parsed.error, 'Task 999 not found');
});

async function makeRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ct-repo-'));
  await g(dir, ['init', '-q', '-b', 'main']);
  await g(dir, ['config', 'user.email', 'test@example.com']);
  await g(dir, ['config', 'user.name', 'Test']);
  await writeFile(join(dir, 'README.md'), '# repo\n');
  await g(dir, ['add', '-A']);
  await g(dir, ['commit', '-q', '-m', 'init']);
  return dir;
}

interface Fixture {
  repo: string;
  markerDir: string;
  marker: string;
  worktreePath: string;
  branch: string;
  projectId: string;
  taskId: string;
}

/** repo + worktree + task + project with teardownCommands (`echo run >> marker`,
 *  `exit 7`, `pwd >> marker`). The marker file lives OUTSIDE the repo so it
 *  proves once / order / cwd. No Docker anywhere. */
async function makeFixture(name: string, extraProject: Record<string, unknown> = {}): Promise<Fixture> {
  const repo = await makeRepo();
  const markerDir = await mkdtemp(join(tmpdir(), 'ct-marker-'));
  const marker = join(markerDir, 'teardown.log');
  const projectId = `dw${name}`;
  await saveConfig({
    port: 17777,
    providers: [],
    projects: [
      {
        id: projectId,
        name: 'P',
        description: '',
        workingDir: repo,
        agentId: 'a',
        active: true,
        teardownCommands: [`echo run >> ${marker}`, 'exit 7', `pwd >> ${marker}`],
        ...extraProject,
      },
    ],
  });
  const { branch, worktreePath } = await ensureWorktree(repo, `${projectId}-1`, 'Discard Me!');
  await createTask({
    projectId,
    title: 'Discard Me!',
    objective: 'o',
    checklist: [],
    status: 'active',
    blockedReason: null,
    noProgressCount: 0,
    maxNoProgress: 5,
    lockedAt: null,
    worktreePath,
    branch,
  });
  return { repo, markerDir, marker, worktreePath, branch, projectId, taskId: `${projectId}-1` };
}

const branchExists = async (repo: string, branch: string) => {
  try {
    await g(repo, ['rev-parse', '--verify', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
};

/** Marker: exactly one `run` line then the worktree pwd — proves once, in
 *  order, in the right cwd. */
const assertMarker = async (marker: string, worktreePath: string) => {
  const content = await readFile(marker, 'utf8');
  const lines = content.split('\n').filter(Boolean);
  assert.equal(lines.filter((l) => l === 'run').length, 1, content);
  assert.equal(lines.length, 2, content);
  assert.ok(lines[1].startsWith(worktreePath), content);
};

const cleanup = async (f: Fixture) => {
  await rm(f.repo, { recursive: true, force: true });
  await rm(f.markerDir, { recursive: true, force: true });
};

test('task_discard_worktree runs teardown once in order, removes the worktree, notes the failure', async () => {
  const f = await makeFixture('disc');
  try {
    const res = await taskDiscardWorktreeTool.execute({ task_id: f.taskId }, ctx());
    const body = JSON.parse(res.content);
    assert.equal(body.ok, true);

    await assertMarker(f.marker, f.worktreePath);
    await assert.rejects(() => stat(f.worktreePath));
    assert.ok(await branchExists(f.repo, f.branch));

    const task = await getTaskById(f.taskId);
    assert.equal(task!.worktreePath, null);
    const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${f.taskId}'`)) as any[];
    const sys = msgs.find((m) => m.messageType === 'system');
    assert.ok(sys, 'expected a system message');
    assert.ok(sys.content.includes('exit 7'), sys.content);
    assert.ok(sys.content.includes('1 of 3 command(s) failed'), sys.content);
  } finally {
    await cleanup(f);
  }
});

test('task_discard_worktree aborted by a failed push runs no teardown and keeps the worktree', async () => {
  // repositoryUrl points at a non-existent path: the gating push fails, the
  // discard aborts before the beforeRemove hook — resources stay with the worktree.
  const f = await makeFixture('pushfail', { repositoryUrl: join(tmpdir(), 'nope.git') });
  try {
    const res = await taskDiscardWorktreeTool.execute({ task_id: f.taskId }, ctx());
    const body = JSON.parse(res.content);
    assert.ok(body.error.includes('Discard aborted'));

    await assert.rejects(() => stat(f.marker), 'teardown must not run when the push fails');
    await stat(f.worktreePath); // still there
    assert.ok(await branchExists(f.repo, f.branch));
  } finally {
    await cleanup(f);
  }
});

test('task_delete runs teardown exactly once (push failure cannot double-run it) and removes the worktree', async () => {
  // repositoryUrl points at a non-existent path: the first discardWorktree (with
  // push) fails and the tool retries without push — teardown ran before both,
  // exactly once, and never again on the retry.
  const f = await makeFixture('del', { repositoryUrl: join(tmpdir(), 'nope.git') });
  try {
    const res = await taskDeleteTool.execute({ task_id: f.taskId }, ctx());
    const body = JSON.parse(res.content);
    assert.equal(body.ok, true);

    await assertMarker(f.marker, f.worktreePath);
    await assert.rejects(() => stat(f.worktreePath));
    assert.ok(await branchExists(f.repo, f.branch));
    assert.equal(await getTaskById(f.taskId), null);
  } finally {
    await cleanup(f);
  }
});

test('task_delete on a task without a worktree deletes it without teardown', async () => {
  const f = await makeFixture('nowt');
  try {
    const task = await getTaskById(f.taskId);
    task!.worktreePath = null;
    task!.branch = null;
    await saveTask(task!);

    const res = await taskDeleteTool.execute({ task_id: f.taskId }, ctx());
    const body = JSON.parse(res.content);
    assert.equal(body.ok, true);
    assert.equal(await getTaskById(f.taskId), null);
    // releaseTaskEnv had no worktree: nothing ran.
    await assert.rejects(() => stat(f.marker));
  } finally {
    await cleanup(f);
  }
});
