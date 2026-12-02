import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TaskMessage } from './db.js';

// File-scope CARETAKER_HOME: every test in this file shares one temp store.
let testHome: string;
let db: typeof import('./db.js');
let sessions: typeof import('../session/store.js');

before(async () => {
  testHome = await mkdtemp(join(tmpdir(), 'caretaker-db-cycle-test-'));
  process.env.CARETAKER_HOME = testHome;
  db = await import('./db.js');
  sessions = await import('../session/store.js');
});

after(async () => {
  await rm(testHome, { recursive: true, force: true });
  delete process.env.CARETAKER_HOME;
});

test('setCycleOutcome updates only the outcome', async () => {
  const m = await db.addTaskMessage({
    taskId: 'p-1', role: 'assistant', messageType: 'cycle', content: '',
    sessionId: 's1', sessionAgentId: 'a', cycleRole: 'developer', cycleOutcome: 'running',
  });
  await db.setCycleOutcome(m.id, 'handoff');
  const [row] = (await db.runQuery(`SELECT * FROM task_messages WHERE taskId = 'p-1'`)) as TaskMessage[];
  assert.equal(row!.cycleOutcome, 'handoff');
  assert.equal(row!.sessionId, 's1');
});

test('deleteTask removes cycle sessions and tolerates missing files', async () => {
  const meta = await sessions.createSession({ agentId: 'a', title: 'c', taskId: 'p-2', projectId: 'p', taskRole: 'developer' });
  await db.addTaskMessage({
    taskId: 'p-2', role: 'assistant', messageType: 'cycle', content: '',
    sessionId: meta.id, sessionAgentId: 'a', cycleRole: 'developer', cycleOutcome: 'handoff',
  });
  await db.addTaskMessage({
    taskId: 'p-2', role: 'assistant', messageType: 'cycle', content: '',
    sessionId: 'gone', sessionAgentId: 'nobody', cycleRole: 'developer', cycleOutcome: 'handoff',
  });
  await db.deleteTask('p-2');
  await assert.rejects(sessions.readSession('a', meta.id));
});

test('releaseInterruptedTasks frees locks and aborts running cycles left by a stop (issue #5)', async () => {
  const base = {
    projectId: 'p', title: 't', objective: 'o', status: 'active', checklist: [],
    noProgressCount: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  } as any;
  await db.saveTask({ ...base, id: 'p-10', seq: 10, lockedAt: '2026-01-01T00:00:00.000Z' });
  await db.saveTask({ ...base, id: 'p-11', seq: 11, lockedAt: null });
  const running = await db.addTaskMessage({
    taskId: 'p-10', role: 'assistant', messageType: 'cycle', content: '',
    sessionId: 's10', sessionAgentId: 'a', cycleRole: 'developer', cycleOutcome: 'running',
  });
  const closed = await db.addTaskMessage({
    taskId: 'p-11', role: 'assistant', messageType: 'cycle', content: '',
    sessionId: 's11', sessionAgentId: 'a', cycleRole: 'developer', cycleOutcome: 'handoff',
  });

  assert.deepEqual(await db.releaseInterruptedTasks(), ['p-10']);

  const t10 = await db.getTaskById('p-10');
  assert.equal(t10!.lockedAt, null);
  assert.equal(t10!.updatedAt, base.updatedAt, 'keeps its place in the heartbeat queue');
  const msgs = (await db.runQuery(`SELECT * FROM task_messages`)) as TaskMessage[];
  assert.equal(msgs.find((m) => m.id === running.id)!.cycleOutcome, 'aborted');
  assert.equal(msgs.find((m) => m.id === closed.id)!.cycleOutcome, 'handoff');
  assert.ok(msgs.some((m) => m.taskId === 'p-10' && m.messageType === 'system'));
  assert.ok(!msgs.some((m) => m.taskId === 'p-11' && m.messageType === 'system'));

  assert.deepEqual(await db.releaseInterruptedTasks(), [], 'nothing left on a second boot');
});
