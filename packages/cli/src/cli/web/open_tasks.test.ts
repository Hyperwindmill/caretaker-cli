import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-open-tasks-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenTask } from 'webview-ui/bridge';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import { createTask, saveTask, type Task } from '../../store/db.js';
import { onOpenTasks, openTasks, readTask, startOpenTasks, stopOpenTasks } from './open_tasks.js';
import { unreadSaved } from './unread_chats.js';

after(async () => {
  stopOpenTasks();
  await unreadSaved();
  rmSync(home, { recursive: true, force: true });
});

const agent = (id: string) => ({ id, name: id }) as AgentConfig;
const project = { id: 'p', name: 'Site', agentId: 'dev', plannerAgentId: 'plan' } as ProjectConfig;
const task = (seq: number, status: Task['status'], more: Partial<Task> = {}): Task =>
  ({ id: `p-${seq}`, projectId: 'p', seq, title: `t${seq}`, status, checklist: [], createdAt: `2026-12-0${seq}T00:00:00Z`, ...more }) as Task;

test('lists what is open, what asks for the user first', () => {
  const list = openTasks(
    [
      task(1, 'draft'),
      task(2, 'paused'),
      task(3, 'planning'),
      task(4, 'active', { checklist: [{ id: 'a', text: 'a', status: 'done', order: 0 }, { id: 'b', text: 'b', status: 'pending', order: 1 }] }),
      task(5, 'blocked', { blockedReason: 'no key' }),
      task(6, 'done'),
      task(7, 'done'),
      task(8, 'active', { archived: true }),
      task(9, 'draft', { projectId: 'gone' }),
    ],
    [project],
    [agent('dev'), agent('plan')],
    { 'p-6': 'unread' },
  );
  assert.deepEqual(
    list.map((t) => [t.id, t.mark, t.agentId]),
    [['p-5', 'confirm', 'dev'], ['p-6', 'unread', 'dev'], ['p-4', 'working', 'dev'], ['p-3', 'working', 'plan'], ['p-1', undefined, 'dev'], ['p-2', undefined, 'dev']],
  );
  assert.equal(list[0].reason, 'no key');
  assert.deepEqual([list[2].stepsDone, list[2].steps], [1, 2]);
});

test('a task whose chat is still there has no notice of its own', () => {
  mkdirSync(join(home, 'sessions', 'dev'), { recursive: true });
  writeFileSync(join(home, 'sessions', 'dev', 'here.jsonl'), '');
  const by = (sessionId: string) => ({ origin: { agentId: 'dev', sessionId } });
  const list = openTasks([task(1, 'blocked', by('here')), task(2, 'blocked', by('deleted')), task(3, 'blocked')], [project], [agent('dev')], {});
  assert.deepEqual(Object.fromEntries(list.map((t) => [t.id, t.fromChat])), { 'p-1': true, 'p-2': undefined, 'p-3': undefined });
});

test('follows the tasks, and keeps a finished one until it is opened', async () => {
  writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [], projects: [project] }));
  writeFileSync(join(home, 'agents.json'), '[]');
  let list: OpenTask[] = [];
  startOpenTasks();
  const stop = onOpenTasks((tasks) => (list = tasks));
  const until = async (wanted: string) => {
    const now = () => list.map((t) => `${t.status}:${t.mark ?? ''}`).join();
    for (let i = 0; i < 300 && now() !== wanted; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(now(), wanted);
  };
  const { status: _status, ...fields } = task(1, 'draft');
  const made = await createTask({ ...fields, status: 'draft' } as Parameters<typeof createTask>[0]);
  await until('draft:');
  await saveTask({ ...made, status: 'active' });
  await until('active:working');
  await saveTask({ ...made, status: 'done' });
  await until('done:unread');
  await readTask(made.id);
  assert.deepEqual(list, []);
  stop();
});
