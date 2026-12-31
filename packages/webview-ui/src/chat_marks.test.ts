import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressingMark, waitingChats } from './chat_marks.js';

const chats = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, updatedAt: '' }));

test('a closed group shows its most pressing mark', () => {
  assert.equal(pressingMark(chats, {}), undefined);
  assert.equal(pressingMark(chats, { a: 'working', c: 'unread' }), 'unread');
  assert.equal(pressingMark(chats, { a: 'failed', b: 'confirm', c: 'unread' }), 'confirm');
  assert.equal(pressingMark(chats.slice(0, 1), { b: 'confirm' }), undefined);
});

test('those at work do not wait for the user, nor the one on screen, nor one not listed', () => {
  const marks = { a: 'working', b: 'confirm', c: 'unread', gone: 'unread' } as const;
  assert.equal(waitingChats(chats, marks, null), 2);
  assert.equal(waitingChats(chats, marks, 'b'), 1);
});
