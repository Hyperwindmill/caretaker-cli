import { test } from 'node:test';
import assert from 'node:assert/strict';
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
