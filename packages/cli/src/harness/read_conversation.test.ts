import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConversationTool } from './read_conversation.js';
import { assistantMessage, toolMessage, userMessage } from '../session/store.js';
import type { MessageRecord } from '../session/types.js';

const compaction: MessageRecord = {
  v: 1,
  type: 'compaction',
  id: 'c',
  role: 'compaction',
  content: 'the note says port',
  compaction: { kind: 'summary', before: 1, after: 1, keep: 0, cut: 100 },
  createdAt: '2027-01-01T10:00:00.000Z',
};
const call = (id: string, name: string, args: object) => assistantMessage([{ type: 'tool_use', id, name, args }]);
const records = [
  userMessage('Use the port 4711, please'),
  call('1', 'bash', { command: 'start --port 4711' }),
  toolMessage('1', 'x'.repeat(20_000) + ' listening on PORT 4711'),
  compaction,
  call('2', 'read_conversation', { search: 'port' }),
  toolMessage('2', '#0 port 4711'),
  userMessage('passed on: port', { ownText: '' }),
];
const ask = async (args: object) =>
  (await readConversationTool(records).execute(args, {} as never)).content;

test('search finds messages, calls and results, not its own answers nor the note', async () => {
  const lines = (await ask({ search: 'port' })).split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /^#0 \S+ \S+ user: Use the port/);
  assert.match(lines[1]!, /^#1 .* you: .*--port/);
  assert.match(lines[2]!, /^#2 .* result of bash: .*listening on PORT/);
  assert.match(lines[3]!, /^#5 .* not written by the user: /);
  assert.match(await ask({ search: 'port nowhere' }), /Nothing found/);
});

test('reading goes on from where it stopped', async () => {
  const first = await ask({ from: 0 });
  assert.match(first, /^#0 .* user\nUse the port 4711, please\n\n#1 /);
  const next = /\[Goes on: from (\d+), offset (\d+)\]$/.exec(first)!;
  assert.equal(next[1], '2');
  assert.ok(first.length < 17_000);
  const second = await ask({ from: 2, offset: Number(next[2]) });
  assert.match(second, /listening on PORT 4711\n\n#3 /);
  assert.match(second, /\[End of the conversation\]$/);
});

test('wrong arguments are told', async () => {
  await assert.rejects(ask({}), /give `search` or `from`/);
  await assert.rejects(ask({ from: 99 }), /last message is number 5/);
  await assert.rejects(ask({ from: -1 }), /whole number/);
});
