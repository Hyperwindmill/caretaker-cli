import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityOf, chatReducer, initialChatState } from './chat_state.js';

test('tool call closes the streaming assistant span', () => {
  let s = chatReducer(initialChatState, { kind: 'append-chunk', text: 'a' });
  s = chatReducer(s, { kind: 'tool-call', id: 't', name: 'x', args: {} });
  s = chatReducer(s, { kind: 'append-chunk', text: 'b' });
  assert.deepEqual(s.items.map((i) => i.kind), ['assistant', 'tool', 'assistant']);
  assert.equal((s.items[0] as { streaming: boolean }).streaming, false);
});

test('a repeated tool-call id refines the args in place', () => {
  let s = chatReducer(initialChatState, { kind: 'tool-call', id: 't', name: 'Bash', args: {} });
  s = chatReducer(s, { kind: 'append-chunk', text: 'b' });
  s = chatReducer(s, { kind: 'tool-call', id: 't', name: 'Bash', args: { command: 'ls' } });
  assert.deepEqual(s.items.map((i) => i.kind), ['tool', 'assistant']);
  assert.deepEqual((s.items[0] as { args: unknown }).args, { command: 'ls' });
});

test('load-history: a result saved before its call is merged into one block', () => {
  const s = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [
      { id: '1', role: 'tool', toolCallId: 't', content: 'out', createdAt: '' },
      {
        id: '2',
        role: 'assistant',
        content: '',
        parts: [{ type: 'tool_use', id: 't', name: 'Bash', args: { command: 'ls' } }],
        createdAt: '',
      },
    ],
  });
  assert.deepEqual(s.items, [
    { kind: 'tool', id: 't', name: 'Bash', args: { command: 'ls' }, result: 'out', createdAt: '' },
  ]);
});

test('load-history: recap becomes a labeled bubble, streaming flag sets status', () => {
  const s = chatReducer(initialChatState, {
    kind: 'load-history',
    streaming: true,
    messages: [
      { id: '1', role: 'user', content: 'p', createdAt: '' },
      { id: '2', role: 'assistant', content: 'R', recap: true, createdAt: '' },
    ],
  });
  assert.equal(s.status, 'streaming');
  assert.deepEqual(s.items.at(-1), { kind: 'assistant', text: 'R', streaming: false, label: 'Cycle recap', createdAt: '' });
});

test('load-history without the streaming flag is idle', () => {
  const s = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [{ id: '1', role: 'user', content: 'p', createdAt: '' }],
  });
  assert.equal(s.status, 'idle');
});

test('history items carry the stored time, live items the current one', () => {
  let s = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [{ id: '1', role: 'user', content: 'p', createdAt: '2026-11-27T10:00:00.000Z' }],
  });
  assert.equal(s.items[0]!.createdAt, '2026-11-27T10:00:00.000Z');
  const before = Date.now();
  s = chatReducer(s, { kind: 'send-user', text: 'q' });
  s = chatReducer(s, { kind: 'append-chunk', text: 'a' });
  for (const item of s.items.slice(1)) assert.ok(Date.parse(item.createdAt!) >= before);
});

test('queued messages: sent ones become one user turn, returned ones wait for the message box', () => {
  let s = initialChatState;
  for (const id of ['a', 'b', 'c', 'd']) s = chatReducer(s, { kind: 'queue-add', message: { id, text: id } });
  s = chatReducer(s, { kind: 'queue-removed', id: 'b' });
  s = chatReducer(s, { kind: 'append-chunk', text: 'answer' });
  s = chatReducer(s, { kind: 'done' });
  s = chatReducer(s, { kind: 'queue-sent', ids: ['a', 'c'] });
  assert.equal(s.status, 'streaming');
  assert.deepEqual(s.items.map((i) => (i as { text: string }).text), ['answer', 'a\n\nc']);
  s = chatReducer(s, { kind: 'queue-returned', ids: ['a', 'd'] });
  assert.deepEqual(s.returned.map((m) => m.id), ['d']);
  assert.deepEqual(s.queue, []);
  // A view that was cleared in the meantime ignores them.
  const cleared = chatReducer(s, { kind: 'clear' });
  assert.equal(chatReducer(cleared, { kind: 'queue-sent', ids: ['a'] }), cleared);
});

test('an approval of the supervisor goes on the last call with its id, live and from the stored result', () => {
  const approval = { tool: 'bash', reason: 'asked for' };
  // Some providers number their calls anew at every turn.
  let s = chatReducer(initialChatState, { kind: 'tool-call', id: '0', name: 'bash', args: {} });
  s = { ...s, items: [...s.items, { ...s.items[0] }] };
  s = chatReducer(s, { kind: 'supervised', id: '0', approval });
  assert.deepEqual(s.items.map((it) => it.kind === 'tool' && it.supervised), [undefined, [approval]]);

  const loaded = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [
      { id: '1', role: 'assistant', content: '', parts: [{ type: 'tool_use', id: 't', name: 'bash', args: {} }], createdAt: '' },
      { id: '2', role: 'tool', toolCallId: 't', content: 'out', supervised: [approval], createdAt: '' },
    ],
  });
  assert.deepEqual(loaded.items.map((it) => it.kind === 'tool' && it.supervised), [[approval]]);
});

test('calls being written are shown until each begins', () => {
  const draft = (index: number, chars: number) => ({ index, name: 'bash', chars, start: '{', end: '' });
  let s = chatReducer(initialChatState, { kind: 'tool-draft', draft: draft(0, 1) });
  s = chatReducer(s, { kind: 'tool-draft', draft: draft(0, 9) });
  s = chatReducer(s, { kind: 'tool-draft', draft: draft(1, 5) });
  assert.deepEqual(s.drafts.map((d) => d.chars), [9, 5]);
  assert.equal(activityOf(s), 'tool');
  s = chatReducer(s, { kind: 'tool-call', id: 'a', name: 'bash', args: {} });
  assert.deepEqual(s.drafts.map((d) => d.index), [1], 'the second waits for the first');
  assert.equal(activityOf(s), undefined);
  assert.deepEqual(chatReducer(s, { kind: 'done' }).drafts, []);
  assert.equal(activityOf(chatReducer(s, { kind: 'tool-draft', draft: { ...draft(0, 1), name: 'mcp__canvas__canvas_create' } })), 'canvas');
});

test('a run opened midway: events keep their time, a queued message comes once', () => {
  const at = '2026-01-02T03:04:05.000Z';
  let s = chatReducer(initialChatState, { kind: 'queue-add', message: { id: 'q', text: 'more' } });
  s = chatReducer(s, { kind: 'load-history', messages: [], streaming: true });
  s = chatReducer(s, { kind: 'send-user', text: 'go', at });
  s = chatReducer(s, { kind: 'append-chunk', text: 'ok', at });
  s = chatReducer(s, { kind: 'queue-add', message: { id: 'q', text: 'more' }, at });
  assert.equal(s.status, 'streaming');
  assert.deepEqual(s.items.map((i) => i.createdAt), [at, at]);
  assert.equal(s.queue.length, 1);
});

test('each answer keeps the model that wrote it, saved or live', () => {
  const at = '2026-01-01T10:00:00.000Z';
  let state = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [
      { id: '1', role: 'assistant', content: 'old', model: 'a', createdAt: at },
      { id: '2', role: 'assistant', content: 'older caretaker', createdAt: at },
    ],
  });
  state = chatReducer(state, { kind: 'model', model: 'b' });
  state = chatReducer(state, { kind: 'append-chunk', text: 'new' });
  state = chatReducer(state, { kind: 'model', model: 'c' });
  state = chatReducer(state, { kind: 'append-chunk', text: ' text' });
  state = chatReducer(state, { kind: 'done' });
  assert.deepEqual(state.items.map((i) => (i.kind === 'assistant' ? i.model : null)), ['a', undefined, 'b']);
});

test('a wake-up is a line of caretaker, live and reloaded, never a message of the user', () => {
  const events = [{ kind: 'task', id: 'w-1', title: 'Export', status: 'blocked', reason: 'no key' }, { kind: 'timer', note: 'look at the build' }] as const;
  const live = chatReducer(initialChatState, { kind: 'wake', events: [...events] });
  assert.equal(live.status, 'streaming');
  const saved = chatReducer(initialChatState, {
    kind: 'load-history',
    messages: [{ id: '1', role: 'user', content: 'x', wake: [...events], createdAt: '2026-01-01T00:00:00Z' }],
  });
  for (const { items } of [live, saved]) {
    assert.deepEqual(items.map((i) => i.kind), ['notice', 'notice']);
    assert.match((items[0] as { text: string }).text, /Export.*no key/);
  }
});
