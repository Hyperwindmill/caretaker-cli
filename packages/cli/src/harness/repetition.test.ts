import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { __resetFetch, __setFetch, run } from './loop.js';
import { mapMessagesToChat } from './history.js';
import { LOOP_CALLS, LOOP_CHARS, ModelLoop, RepetitionDetector } from './repetition.js';
import type { MessageRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';
import type { Tool } from './tools/index.js';

afterEach(__resetFetch);

/** Where the text, arriving in pieces, is called a loop. -1: never. */
function stopsAt(text: string, piece = 7): number {
  const detector = new RepetitionDetector();
  for (let i = 0; i < text.length; i += piece) if (detector.push(text.slice(i, i + piece))) return i;
  return -1;
}
const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join('\n');
const sentence = (i: number) => `Sentence ${i * 7919} says something of its own about item ${i * 104729}. `;
const paragraph = (from: number, n: number) => Array.from({ length: n }, (_, i) => sentence(from + i)).join('');

test('loops are seen, whatever their length', () => {
  const start = paragraph(1, 40);
  for (const unit of ['a', '\n', 'OK. ', 'Let me write it now.\n\n', paragraph(900, 2), paragraph(900, 40)]) {
    const at = stopsAt(start + unit.repeat(60_000 / unit.length + 1));
    const takes = unit.length <= 200 ? LOOP_CHARS / 8 : LOOP_CHARS;
    const limit = start.length + 4 * unit.length + takes + 200;
    assert.ok(at > start.length + takes * 0.9 && at < limit, `${JSON.stringify(unit.slice(0, 20))}: ${at}`);
  }
});

test('a few words over and over are stopped within a screen, as seen from a real model', () => {
  const at = stopsAt(`Il loop era nel testo della risposta, il loop che hai visto, il loop ${'nel testo, '.repeat(200)}`);
  assert.ok(at > 0 && at < 1_200, String(at));
  // A rule, a row of zeros, a phrase asked for fifty times.
  for (const text of ['-'.repeat(900), '0, '.repeat(300), 'I will not do it again.\n'.repeat(40)]) assert.equal(stopsAt(text), -1);
});

test('a loop in no fixed order, or with a rare new word, is still a loop', () => {
  const said = ['Wait, let me check the file again.\n', 'Actually, I should write the test first.\n', 'OK, let me do that now, step by step.\n'];
  assert.ok(stopsAt(lines(1500, (i) => said[(i * i + (i >> 2)) % 3])) > 0);
  assert.ok(stopsAt(lines(1500, (i) => said[i % 3] + (i % 100 === 0 ? `#${i}` : ''))) > 0);
});

test('tables, lists, logs, data and code are not loops', () => {
  const texts = {
    table: lines(1000, (i) => `| item-${i} | yes | no | yes | no | not available |`),
    checklist: lines(1000, (i) => `- [x] Step ${i}: update the file and run the tests again`),
    log: lines(1000, (i) => `2027-01-01T10:${String(i % 60).padStart(2, '0')}:${i} INFO  worker heartbeat ok, nothing to do`),
    json: JSON.stringify(Array.from({ length: 800 }, (_, i) => ({ id: i, active: true, tags: [], owner: null, notes: '' })), null, 2),
    code: lines(300, (i) => `  it('handles case ${i}', () => {\n    expect(run(cases[${i}])).toEqual(expected[${i}]);\n  });\n`),
  };
  for (const [name, text] of Object.entries(texts)) assert.equal(stopsAt(text), -1, name);
  assert.equal(stopsAt(`${'-'.repeat(900)}\n${paragraph(1, 300)}`), -1);
});

const agent: AgentConfig = { id: 'a1', name: 'test', systemPrompt: '', provider: 'p', model: 'm', allowedTools: [], maxTurns: 0 };
const provider: ProviderConfig = { name: 'p', endpoint: 'http://x' };
const chunk = (delta: object, finish_reason?: string) =>
  new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);

/** A server that never ends its answer, until nobody listens. */
function endless(first: object, again: object) {
  const seen = { closed: false };
  __setFetch(async () => {
    let n = 0;
    return new Response(
      new ReadableStream({
        pull: (c) => c.enqueue(chunk(n++ ? again : first)),
        cancel: () => void (seen.closed = true),
      }),
    );
  });
  return seen;
}
const code = (expected: string) => (err: unknown) => err instanceof ModelLoop && err.by.code === expected;
const saving = (saved: MessageRecord[]) => ({ onMessage: (m: MessageRecord) => void saved.push(m) });
const textOf = (saved: MessageRecord[]) => JSON.stringify(mapMessagesToChat(saved));

test('a loop in the text or in the reasoning stops the run, closes the connection and is not kept', async () => {
  for (const [field, expected] of [['content', 'error.loopText'], ['reasoning_content', 'error.loopReasoning']]) {
    const server = endless({ [field]: 'Here is the answer. ' }, { [field]: 'Let me write it now. ' });
    const saved: MessageRecord[] = [];
    await assert.rejects(run({ agent, provider, tools: [], prompt: 'go', skipMemoryRecall: true }, saving(saved)), code(expected));
    assert.ok(server.closed);
    assert.equal(saved.length, 1);
    assert.ok(JSON.stringify(saved[0]).includes('Here is the answer.'));
    assert.ok(JSON.stringify(saved[0]).length < 1_000);
    assert.match(textOf(saved), /\[Stopped: the model kept repeating itself\.\]/);
  }
});

test('a loop in the arguments of a call stops the run, and the call is not run', async () => {
  const call = (args: string) => ({ tool_calls: [{ index: 0, id: 'c', function: { name: 'look', arguments: args } }] });
  endless(call('{"command":"'), { tool_calls: [{ index: 0, function: { arguments: 'echo done; ' } }] });
  const saved: MessageRecord[] = [];
  const look: Tool = { name: 'look', description: '', parameters: { type: 'object' }, execute: async () => assert.fail('was run') };
  await assert.rejects(run({ agent, provider, tools: [look], prompt: 'go', skipMemoryRecall: true }, saving(saved)), code('error.loopArguments'));
  assert.ok(!saved[0].parts!.some((p) => p.type === 'tool_use'));
});

test('the same call with the same result is stopped at the limit, not when something changes', async () => {
  let n = 0;
  let asked = 0;
  __setFetch(async () => {
    const call = { tool_calls: [{ index: 0, id: `c${asked}`, function: { name: 'look', arguments: '{}' } }] };
    return ++asked > LOOP_CALLS * 2
      ? new Response(chunk({ content: 'ok' }, 'stop'))
      : new Response(chunk(call, 'tool_calls'));
  });
  const look = (content: () => string): Tool => ({
    name: 'look', description: '', parameters: { type: 'object' }, execute: async () => ({ content: content() }),
  });
  const start = (tool: Tool) => run({ agent, provider, tools: [tool], prompt: 'go', skipMemoryRecall: true });
  await assert.rejects(start(look(() => 'pending')), code('error.loopCall'));
  assert.equal(asked, LOOP_CALLS);
  asked = 0;
  assert.equal((await start(look(() => `${n++}%`))).text, 'ok');
});
