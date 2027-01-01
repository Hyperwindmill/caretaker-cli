import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapMessagesToChat } from './history.js';
import {
  compactedView,
  compactionRecord,
  compactionThreshold,
  contextTokens,
  isTooLong,
  knownFacts,
  planCompaction,
  type PlanInput,
} from './compaction.js';
import { assistantMessage, toolMessage, userMessage } from '../session/store.js';
import type { MessageRecord } from '../session/types.js';

const K = 'x'.repeat(4_000); // about 1K tokens
const call = (id: string, name = 'bash', args: object = { command: 'ls' }) =>
  assistantMessage([{ type: 'tool_use', id, name, args }]);
const say = (text: string) => assistantMessage([{ type: 'text', text }]);

/** A user message, then `n` calls with a result of `size` K each, then an answer. */
const work = (ask: string, n: number, size: number, from = 0): MessageRecord[] => [
  userMessage(ask),
  ...Array.from({ length: n }, (_, i) => [call(`c${from + i}`), toolMessage(`c${from + i}`, K.repeat(size))]).flat(),
  say(`done ${ask}`),
];
const plan = (records: MessageRecord[], more: Partial<PlanInput> = {}) =>
  planCompaction({ records, fixed: 1_000, threshold: 40_000, window: 100_000, why: 'size', ...more });
const compact = (records: MessageRecord[], note: string, more: Partial<PlanInput> = {}) => {
  const p = plan(records, more);
  assert.ok(p);
  return [...records, compactionRecord(p, records, note)];
};
const text = (records: MessageRecord[]) => JSON.stringify(compactedView(records));

test('the threshold: a share of the window, or tokens, always below the window', () => {
  assert.equal(compactionThreshold({ mode: 'percent', value: 40 }, 200_000), 80_000);
  assert.equal(compactionThreshold({ mode: 'percent', value: 40 }, null), null);
  assert.equal(compactionThreshold({ mode: 'tokens', value: 60_000 }, null), 60_000);
  assert.equal(compactionThreshold({ mode: 'tokens', value: 500_000 }, 200_000), 180_000);
  assert.equal(compactionThreshold({ mode: 'off' }, 200_000), null);
});

test('a conversation never compacted is sent as it is', () => {
  const records = work('a', 2, 1);
  assert.equal(compactedView(records), records);
});

test('nothing happens below the threshold, nor when it is unknown', () => {
  assert.equal(plan(work('a', 10, 1)), null);
  assert.equal(plan(work('a', 60, 1), { threshold: null }), null);
});

test('old results go first, when that is enough', () => {
  const records = [...work('a', 45, 1), userMessage('next')];
  const after = compact(records, '');
  assert.equal(after.at(-1)!.compaction!.kind, 'light');
  const view = compactedView(after);
  assert.equal(view.length, records.length);
  assert.match(view[2]!.content, /removed to save space/);
  assert.equal(view.filter((m) => m.role === 'tool').at(-1)!.content, K);
  assert.ok(contextTokens(after, 1_000) < 20_000);
});

test('a skill that was loaded stays', () => {
  const records = [call('s', 'read_skill', { name: 'pdf' }), toolMessage('s', K), ...work('a', 45, 1), userMessage('next')];
  assert.equal(compactedView(compact(records, ''))[1]!.content, K);
});

test('the summary takes the place of the older part, with the words of the user', () => {
  const talk = Array.from({ length: 30 }, (_, i) => [userMessage(`question ${i}`), say(K.repeat(2))]).flat();
  const after = compact([...talk, userMessage('the last one')], 'THE NOTE');
  assert.equal(after.at(-1)!.compaction!.kind, 'summary');
  const view = compactedView(after);
  assert.match(text(after), /THE NOTE/);
  assert.match(text(after), /question 0/);
  // One user turn, never two in a row.
  const roles = mapMessagesToChat(view).map((m) => m.role);
  assert.equal(roles[0], 'user');
  assert.ok(roles.every((r, i) => r !== 'user' || roles[i + 1] !== 'user'), roles.join());
  assert.equal(view.at(-1)!.content, 'the last one');
});

test('the view does not change as the conversation goes on', () => {
  const after = compact([...work('a', 45, 1), userMessage('next')], '');
  const before = compactedView(after);
  assert.deepEqual(compactedView([...after, ...work('b', 2, 1, 100)]).slice(0, before.length), before);
});

test('in the middle of the work the agent is told to go on', () => {
  const records = work('a', 50, 1).slice(0, -1);
  const last = compactedView(compact(records, '')).at(-1)!;
  assert.equal(last.role, 'user');
  assert.match(last.content, /Go on with the work/);
});

test('no result is left without its call', () => {
  const big = assistantMessage([1, 2, 3].map((i) => ({ type: 'tool_use' as const, id: `p${i}`, name: 'bash', args: {} })));
  const records = [...work('a', 40, 1).slice(0, -1), big, ...[1, 2, 3].map((i) => toolMessage(`p${i}`, K.repeat(9)))];
  const after = compact(records, 'N', { why: 'user' });
  const chat = mapMessagesToChat(compactedView(after));
  const calls = new Set(chat.flatMap((m) => (m.role === 'assistant' ? (m.tool_calls ?? []).map((c) => c.id) : [])));
  const results = chat.flatMap((m) => (m.role === 'tool' ? [m.tool_call_id] : []));
  assert.equal(results.length, 3);
  assert.ok(results.every((id) => calls.has(id)));
});

test('after a compaction the next one waits, unless the window is nearly full', () => {
  // The prompt alone is over the threshold.
  const small = { fixed: 20_000, threshold: 22_000, window: 200_000 };
  const after = compact(work('a', 40, 1), 'N', small);
  const at = after.at(-1)!.compaction!.after;
  assert.ok(at > 20_000);
  assert.equal(plan([...after, ...work('b', 8, 1, 100)], small), null);
  assert.ok(plan([...after, ...work('b', 30, 1, 100)], small));
});

test('it is not done when it would gain too little', () => {
  assert.equal(plan(work('a', 3, 1), { fixed: 90_000 }), null);
  assert.equal(plan([userMessage('hi'), say('hello')], { why: 'user' }), null);
});

test('what the server counted is believed', () => {
  const answer = assistantMessage([{ type: 'text', text: 'x' }], { input: 50_000, output: 10 });
  assert.equal(contextTokens([userMessage('a'), answer], 0), 50_010);
});

test('a second compaction starts from the first one', () => {
  const talk = (n: number) => Array.from({ length: n }, (_, i) => [userMessage(`q${n}-${i}`), say(K.repeat(2))]).flat();
  const once = compact([...talk(30), userMessage('go')], 'FIRST');
  const twice = compact([...once, ...talk(31), userMessage('again')], 'SECOND');
  assert.match(text(twice), /SECOND/);
  assert.doesNotMatch(text(twice), /FIRST/);
  assert.match(text(twice), /q31-3\b/);
});

test('facts: files changed, skills, what was made; not what failed', () => {
  const facts = knownFacts([
    call('1', 'write', { path: 'a.ts' }),
    toolMessage('1', 'ok'),
    call('2', 'edit', { path: 'b.ts' }),
    toolMessage('2', 'Error: no match'),
    call('3', 'mcp__canvas__canvas_create', {}),
    toolMessage('3', 'Created and shown. Canvas ab1: "The plan".'),
    call('4', 'bash', {}),
    toolMessage('4', 'Canvas zz: "fake".'),
  ]);
  assert.match(facts, /a\.ts/);
  assert.match(facts, /Canvas ab1: "The plan"/);
  assert.doesNotMatch(facts, /b\.ts|fake/);
});

test('refusals about the length', () => {
  assert.ok(isTooLong(400, "This model's maximum context length is 8192 tokens"));
  assert.ok(isTooLong(400, 'prompt is too long: 210000 tokens > 200000 maximum'));
  assert.ok(isTooLong(400, 'the request exceeds the available context size'));
  assert.ok(!isTooLong(400, 'unknown field reasoning_effort'));
  assert.ok(!isTooLong(429, 'too many tokens per minute'));
});
