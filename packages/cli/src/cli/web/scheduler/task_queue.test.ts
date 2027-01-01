import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '../../../store/db.js';
import { chatCycles, pickTask, type RunningCycle } from './task_queue.js';

const task = (id: string, over: Partial<Task> = {}) => ({ id, updatedAt: `2027-01-01T00:00:0${id}Z`, ...over }) as Task;
const origin = { agentId: 'a', sessionId: 's' };
const none = () => null;
const cycles = (...list: RunningCycle[]) => new Map(list.map((c, i) => [`r${i}`, c]));

test('the oldest goes first, and not twice', () => {
  const tasks = [task('2'), task('1')];
  assert.equal(pickTask(tasks, new Map(), none, 2)?.id, '1');
  assert.equal(pickTask(tasks, new Map([['1', { fromChat: false, dir: null }]]), none, 2)?.id, '2');
});

test("the chats' tasks wait for a place, the others do not", () => {
  const full = cycles({ fromChat: true, dir: null }, { fromChat: true, dir: null });
  assert.equal(pickTask([task('1', { origin })], full, none, 2), undefined);
  assert.equal(pickTask([task('1', { origin })], full, none, 3)?.id, '1');
  assert.equal(pickTask([task('1', { origin }), task('2')], full, none, 2)?.id, '2');
  const byHand = cycles({ fromChat: false, dir: null }, { fromChat: false, dir: null });
  assert.equal(pickTask([task('1', { origin })], byHand, none, 2)?.id, '1');
});

test('one at a time in a folder that is not a repository', () => {
  const dirs: Record<string, string> = { 1: '/work', 2: '/other' };
  const running = cycles({ fromChat: false, dir: '/work' });
  assert.equal(pickTask([task('1'), task('2')], running, (t) => dirs[t.id] ?? null, 2)?.id, '2');
  assert.equal(pickTask([task('1')], running, (t) => dirs[t.id] ?? null, 2), undefined);
});

test('the limit falls back to 2', () => {
  assert.equal(chatCycles({}), 2);
  assert.equal(chatCycles({ coordinator: { maxCycles: 0 } }), 2);
  assert.equal(chatCycles({ coordinator: { maxCycles: 4 } }), 4);
});
