import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, stat, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const g = (cwd: string, args: string[]) => exec('git', args, { cwd });

// File-scope CARETAKER_HOME isolation (mutate at file scope, never inside describe).
const CT_HOME = await mkdtemp(join(tmpdir(), 'ct-teardown-home-'));
process.env.CARETAKER_HOME = CT_HOME;

const { createTask, getTaskById, saveTask, runQuery } = await import('../../../store/db.js');
const { saveConfig } = await import('../../../store/json.js');
const { ensureWorktree, finalizeDone } = await import('../../../lib/task_git.js');
const { releaseTaskEnv, finalizeTaskWorktree, setTeardownDepsForTest } = await import('./task_teardown.js');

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

/** A marker file OUTSIDE the repo proves teardown ran exactly once, in order,
 *  in the right cwd. Entries: `echo run >> marker`, `exit 7`, `pwd >> marker`. */
const MARKER_COMMANDS = (marker: string) => [`echo run >> ${marker}`, 'exit 7', `pwd >> ${marker}`];

interface Fixture {
  repo: string;
  markerDir: string;
  marker: string;
  worktreePath: string;
  branch: string;
  projectId: string;
}

/** Build the shared fixture: repo + worktree + task row + project with
 *  teardownCommands. No Docker anywhere (no dockerImage set). */
async function makeFixture(name: string, extraProject: Record<string, unknown> = {}): Promise<Fixture> {
  const repo = await makeRepo();
  const markerDir = await mkdtemp(join(tmpdir(), 'ct-marker-'));
  const marker = join(markerDir, 'teardown.log');
  const projectId = `tp${name}`;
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
        teardownCommands: MARKER_COMMANDS(marker),
        ...extraProject,
      },
    ],
  });
  const { branch, worktreePath } = await ensureWorktree(repo, `${projectId}-1`, 'Tear the Down!');
  const task = await createTask({
    projectId,
    title: 'Tear the Down!',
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
  assert.ok(task.worktreePath);
  return { repo, markerDir, marker, worktreePath: task.worktreePath, branch, projectId };
}

const cleanup = async (f: Fixture) => {
  await rm(f.repo, { recursive: true, force: true });
  await rm(f.markerDir, { recursive: true, force: true });
};

const branchExists = async (repo: string, branch: string) => {
  try {
    await g(repo, ['rev-parse', '--verify', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
};

test('finalizeTaskWorktree: teardown runs once in order in the agent dir, worktree removed, branch kept, failure noted on the task', async () => {
  const f = await makeFixture('fin');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    const project = { id: f.projectId, name: 'P', workingDir: f.repo, teardownCommands: MARKER_COMMANDS(f.marker) } as any;

    await finalizeTaskWorktree(task, project);

    const marker = await readFile(f.marker, 'utf8');
    const lines = marker.split('\n').filter(Boolean);
    // Exactly one `run` line, then the worktree's realpath (order: entry 1 → 3,
    // entry 2 fails without stopping the list). `run` proves exactly-once.
    assert.equal(lines.filter((l) => l === 'run').length, 1);
    assert.equal(lines.length, 2, `marker should have run + pwd lines: ${marker}`);
    assert.ok(lines[1].startsWith(f.worktreePath), `pwd line should be inside the worktree: ${lines[1]}`);
    // Worktree gone, branch kept.
    await assert.rejects(() => stat(f.worktreePath));
    assert.ok(await branchExists(f.repo, f.branch));
    // Task mutated in memory (caller saves).
    assert.equal(task.worktreePath, null);
    // The failure was recorded as a system message on the task.
    const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as any[];
    const sys = msgs.find((m) => m.messageType === 'system');
    assert.ok(sys, 'expected a system message');
    assert.ok(sys.content.includes('exit 7'), sys.content);
    assert.ok(sys.content.includes('1 of 3 command(s) failed'), sys.content);
  } finally {
    await cleanup(f);
  }
});

test('releaseTaskEnv with no worktree runs nothing', async () => {
  const f = await makeFixture('nowt');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    task.worktreePath = null;
    await saveTask(task);
    const project = { id: f.projectId, workingDir: f.repo, teardownCommands: MARKER_COMMANDS(f.marker) } as any;

    await releaseTaskEnv(task, project);

    await assert.rejects(() => stat(f.marker));
  } finally {
    await cleanup(f);
  }
});

test('releaseTaskEnv with no teardownCommands writes no message', async () => {
  const f = await makeFixture('nocmd');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    const project = { id: f.projectId, workingDir: f.repo } as any;

    await releaseTaskEnv(task, project);

    await assert.rejects(() => stat(f.marker));
    const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as any[];
    assert.equal(msgs.filter((m) => m.messageType === 'system').length, 0);
  } finally {
    await cleanup(f);
  }
});

test('releaseTaskEnv with a missing project dir still runs teardown (cwd fallback)', async () => {
  const f = await makeFixture('missing');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    // Project dir gone: agentDirIn resolution fails → fallback to worktree root.
    const project = { id: f.projectId, workingDir: join(f.repo, 'no-such-subdir'), teardownCommands: MARKER_COMMANDS(f.marker) } as any;

    await releaseTaskEnv(task, project);

    const marker = await readFile(f.marker, 'utf8');
    assert.ok(marker.includes('run'), `teardown should still run: ${marker}`);
  } finally {
    await cleanup(f);
  }
});

// --- Docker paths -------------------------------------------------------
// Stubbed via setTeardownDepsForTest — no real daemon. The commands never
// actually execute (runTeardown is stubbed too), because the point is WHERE
// they are asked to run: revived container vs. skipped.

/** Stub the docker layer; returns the calls each function saw. */
function stubDocker(state: 'running' | 'stopped' | 'absent', opts: { startFails?: boolean } = {}) {
  const calls = { state: [] as string[], start: [] as string[], run: [] as any[], remove: [] as string[] };
  setTeardownDepsForTest({
    containerState: async (name) => {
      calls.state.push(name);
      return state;
    },
    startContainer: async (name) => {
      calls.start.push(name);
      if (opts.startFails) throw new Error('docker start boom');
    },
    runTeardown: async (cwd: string, commands: string[], container?: string) => {
      calls.run.push({ cwd, commands, container });
      return [];
    },
    removeContainer: async (name) => {
      calls.remove.push(name);
    },
  });
  return calls;
}

test('releaseTaskEnv revives a stopped container before running teardown', async () => {
  const f = await makeFixture('stopped');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    task.dockerContainer = 'caretaker-task-x';
    await saveTask(task);
    const project = { id: f.projectId, workingDir: f.repo, teardownCommands: MARKER_COMMANDS(f.marker) } as any;
    const calls = stubDocker('stopped');

    await releaseTaskEnv(task, project);

    // Asked the state, started the stopped container, ran IN it, removed it.
    assert.deepEqual(calls.state, ['caretaker-task-x']);
    assert.deepEqual(calls.start, ['caretaker-task-x']);
    assert.equal(calls.run.length, 1);
    assert.equal(calls.run[0].container, 'caretaker-task-x');
    assert.deepEqual(calls.remove, ['caretaker-task-x']);
    // Cleared on the in-memory task — callers save.
    assert.equal(task.dockerContainer, null);
    // No system message: nothing failed, nothing skipped.
    const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as any[];
    assert.equal(msgs.filter((m) => m.messageType === 'system').length, 0);
  } finally {
    setTeardownDepsForTest(null);
    await cleanup(f);
  }
});

test('releaseTaskEnv reports a skip (not N exec failures) when the container is gone', async () => {
  const f = await makeFixture('absent');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    task.dockerContainer = 'caretaker-task-y';
    await saveTask(task);
    const project = { id: f.projectId, workingDir: f.repo, teardownCommands: MARKER_COMMANDS(f.marker) } as any;
    const calls = stubDocker('absent');

    await releaseTaskEnv(task, project);

    // No start attempt (nothing to start), no entries run host-side.
    assert.deepEqual(calls.start, []);
    assert.equal(calls.run.length, 0);
    // The skip is a system message naming the container.
    const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as any[];
    const sys = msgs.find((m) => m.messageType === 'system');
    assert.ok(sys, 'expected a system message');
    assert.ok(sys.content.includes('Teardown skipped'), sys.content);
    assert.ok(sys.content.includes('caretaker-task-y'), sys.content);
    // The container field is cleared even though it was already gone.
    assert.equal(task.dockerContainer, null);
  } finally {
    setTeardownDepsForTest(null);
    await cleanup(f);
  }
});

test('releaseTaskEnv skips (does not run host-side) when docker start fails', async () => {
  const f = await makeFixture('startfail');
  try {
    const task = (await getTaskById(`${f.projectId}-1`))!;
    task.dockerContainer = 'caretaker-task-z';
    await saveTask(task);
    const project = { id: f.projectId, workingDir: f.repo, teardownCommands: MARKER_COMMANDS(f.marker) } as any;
    const calls = stubDocker('stopped', { startFails: true });

    await releaseTaskEnv(task, project);

    // Tried to start, failed → skip message, entries NOT run host-side.
    assert.deepEqual(calls.start, ['caretaker-task-z']);
    assert.equal(calls.run.length, 0);
    await assert.rejects(() => stat(f.marker)); // nothing ran on the host
    const msgs = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as any[];
    const sys = msgs.find((m) => m.messageType === 'system');
    assert.ok(sys, 'expected a system message');
    assert.ok(sys.content.includes('stopped and could not be started'), sys.content);
  } finally {
    setTeardownDepsForTest(null);
    await cleanup(f);
  }
});
