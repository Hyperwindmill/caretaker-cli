import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenTask } from './bridge.js';
import { taskKey, taskMarks } from './chat_marks.js';
import { newNotices } from './chat_notices.js';

test('tells of the conversations that want the user only now', () => {
  const before = { a: 'working', b: 'working', c: 'confirm', d: 'unread', e: 'working' } as const;
  const now = { a: 'unread', b: 'confirm', c: 'confirm', d: 'working', f: 'failed' } as const;
  assert.deepEqual(newNotices(before, now, null), [
    { id: 'a', mark: 'unread' },
    { id: 'b', mark: 'confirm' },
    { id: 'f', mark: 'failed' },
  ]);
});

test('says nothing of the one before the user', () => {
  assert.deepEqual(newNotices({}, { a: 'confirm' }, 'a'), []);
});

test('tells of a task that finishes or is blocked, not of one that goes on', () => {
  const task = (id: string, mark?: OpenTask['mark']) => ({ id, mark }) as OpenTask;
  const before = taskMarks([task('a-1', 'working'), task('a-2', 'working'), task('a-3')]);
  const now = taskMarks([task('a-1', 'unread'), task('a-2', 'confirm'), task('a-3', 'working')]);
  assert.deepEqual(newNotices(before, now, null), [
    { id: 'task:a-1', mark: 'unread' },
    { id: 'task:a-2', mark: 'confirm' },
  ]);
  assert.deepEqual(newNotices(before, now, taskKey('a-2')).length, 1);
});
