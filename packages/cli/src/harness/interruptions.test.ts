import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { run, __setFetch, __resetFetch } from './loop.js';
import { mapMessagesToChat } from './history.js';
import { wireFor } from './wire.js';
import { MAX_RETRIES, retryDelay } from './retry.js';
import type { MessageRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';
import type { Tool } from './tools/index.js';

// Images returned by tools are saved there.
let home = '';
const oldHome = process.env.CARETAKER_HOME;
before(async () => {
  home = await mkdtemp(join(tmpdir(), 'ct-interruptions-'));
  process.env.CARETAKER_HOME = home;
});
after(async () => {
  if (oldHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = oldHome;
  await rm(home, { recursive: true, force: true });
});

const agent: AgentConfig = {
  id: 'a1',
  name: 'test',
  systemPrompt: '',
  provider: 'p',
  model: 'm',
  allowedTools: [],
  maxTurns: 5,
};
const provider: ProviderConfig = { name: 'p', endpoint: 'http://x' };

const sse = (...chunks: object[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join(''), { status: 200 });
const delta = (d: object) => ({ choices: [{ delta: d }] });
const finish = (reason: string) => ({ choices: [{ delta: {}, finish_reason: reason }] });
const call = (args: string, id = 'c1', index = 0) =>
  delta({ tool_calls: [{ index, id, function: { name: 'look', arguments: args } }] });
const answer = () => sse(delta({ content: 'ok' }), finish('stop'));

async function runWith(responses: Array<() => Response>, prov = provider) {
  const ran: unknown[] = [];
  const bodies: any[] = [];
  const saved: MessageRecord[] = [];
  const look: Tool = {
    name: 'look',
    description: '',
    parameters: { type: 'object' },
    execute: async (args) => {
      ran.push(args);
      return { content: 'seen', attachments: [{ mime: 'image/png', data: Buffer.from('x') }] };
    },
  };
  __setFetch(async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return responses[bodies.length - 1]();
  });
  try {
    const result = await run(
      { agent, provider: prov, tools: [look], prompt: 'go', skipMemoryRecall: true },
      { onMessage: (m) => void saved.push(m) },
    );
    return { result, ran, bodies, saved };
  } finally {
    __resetFetch();
  }
}

test('a connection that closes halfway fails the run and runs no tool', async () => {
  await assert.rejects(runWith([() => sse(call('{"path":"/et'))]), /closed before the answer was complete/);
  await assert.rejects(runWith([() => sse(delta({ content: 'half' }))]), /closed before/);
});

test('a call cut by the token limit is not run and the model is told', async () => {
  for (const args of ['{"path":"/et', '', '{}']) {
    const { ran, bodies, result } = await runWith([() => sse(call(args), finish('length')), answer]);
    assert.deepEqual(ran, []);
    assert.equal(result.text, 'ok');
    const [assistant, tool] = bodies[1].messages.slice(-2);
    assert.equal(assistant.tool_calls[0].function.arguments, '{}');
    assert.match(tool.content, /output limit/);
  }
});

test('arguments that are not a JSON object are not run; none at all are an empty object', async () => {
  const bad = await runWith([() => sse(call('[1'), finish('tool_calls')), answer]);
  assert.deepEqual(bad.ran, []);
  assert.match(bad.bodies[1].messages.at(-1).content, /not a valid JSON object/);
  const none = await runWith([() => sse(call(''), finish('tool_calls')), answer]);
  assert.deepEqual(none.ran, [{}]);
});

test('an answer cut by the token limit says so', async () => {
  const { result, saved } = await runWith([() => sse(delta({ content: 'half' }), finish('length'))]);
  assert.match(result.text, /^half\n\n\[Answer cut off/);
  assert.match(saved[0].content, /cut off/);
});

test('images of parallel calls follow every result, and ids are made unique', async () => {
  const { bodies } = await runWith([
    () => sse(call('{}', 'c0', 0), call('{}', 'c1', 1), finish('tool_calls')),
    () => sse(call('{}', 'c0', 0), finish('tool_calls')),
    answer,
  ]);
  const messages = bodies[2].messages.slice(2);
  assert.deepEqual(
    messages.map((m: any) => m.role),
    ['assistant', 'tool', 'tool', 'user', 'assistant', 'tool', 'user'],
  );
  assert.equal(messages[3].content.length, 4);
  assert.notEqual(messages[4].tool_calls[0].id, 'c0');
  assert.equal(messages[5].tool_call_id, messages[4].tool_calls[0].id);
});

test('Gemini: parallel calls sharing an index are told apart, and signatures go back within the run only', async () => {
  const extra_content = { google: { thought_signature: 'SIG' } };
  const part = (id: string | undefined, args: string, more = {}) =>
    delta({ tool_calls: [{ index: 0, id, function: { name: 'look', arguments: args }, ...more }] });
  for (const ids of [['a', 'b'], [undefined, undefined], ['', '']]) {
    const { ran, bodies, saved } = await runWith([
      () => sse(part(ids[0], '{"n":1}', { extra_content }), part(ids[1], '{"n":2}'), finish('stop')),
      answer,
    ]);
    assert.deepEqual(ran, [{ n: 1 }, { n: 2 }]);
    const calls = bodies[1].messages.find((m: any) => m.tool_calls).tool_calls;
    assert.deepEqual(calls[0].extra_content, extra_content);
    assert.equal('extra_content' in calls[1], false);
    assert.ok(!JSON.stringify(saved).includes('SIG'));
  }
});

test('OpenRouter: reasoning blocks are joined and go back in order, within the run only', async () => {
  const piece = (d: object) => delta({ reasoning_details: [d] });
  const text = (index: number, more: object) => piece({ type: 'reasoning.text', index, id: null, ...more });
  const openRouter = { ...provider, endpoint: 'https://openrouter.ai/api/v1' };
  const { bodies, saved } = await runWith(
    [
      () =>
        sse(
          text(0, { text: 'I ', signature: null }),
          text(0, { text: 'look' }),
          text(0, { text: '', signature: 'SIG' }),
          piece({ type: 'reasoning.encrypted', index: 1, data: 'E1' }),
          piece({ type: 'reasoning.encrypted', index: 1, data: 'E2' }),
          text(2, { text: 'again' }),
          call('{}'),
          finish('tool_calls'),
        ),
      answer,
    ],
    openRouter,
  );
  assert.deepEqual(bodies[1].messages.find((m: any) => m.tool_calls).reasoning_details, [
    { type: 'reasoning.text', index: 0, id: null, text: 'I look', signature: 'SIG' },
    { type: 'reasoning.encrypted', index: 1, data: 'E1' },
    { type: 'reasoning.encrypted', index: 1, data: 'E2' },
    { type: 'reasoning.text', index: 2, id: null, text: 'again' },
  ]);
  assert.ok(!JSON.stringify(saved).includes('SIG'));
  assert.equal(bodies[0].session_id, bodies[1].session_id);
  assert.equal(bodies[0].cache_control, undefined);
});

test('OpenRouter: Claude models ask for caching; other endpoints get no extra field', () => {
  const body = (endpoint: string, model: string): any =>
    wireFor('openai').body({ model, messages: [], tools: [], conversationId: 's' }, { endpoint });
  assert.deepEqual(body('https://openrouter.ai/api', 'anthropic/x').cache_control, { type: 'ephemeral' });
  assert.deepEqual(Object.keys(body('http://localhost:11434', 'anthropic/x')).sort(), [
    'messages',
    'model',
    'stream',
    'stream_options',
  ]);
});

test('an error in the middle of the stream fails the run', async () => {
  const broken = { error: { code: 502, message: 'upstream gone' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] };
  await assert.rejects(runWith([() => sse(delta({ content: 'ha' }), broken)]), /p: upstream gone/);
});

test('a server that repeats id and name in every piece of a call still makes one call', async () => {
  const { ran } = await runWith([() => sse(call('{"n"'), call(':1}'), finish('tool_calls')), answer]);
  assert.deepEqual(ran, [{ n: 1 }]);
});

test('a temporary refusal is asked again, a final one is not', async () => {
  const busy = () => new Response('busy', { status: 529, headers: { 'retry-after': '0' } });
  assert.equal((await runWith([busy, busy, answer])).bodies.length, 3);
  await assert.rejects(runWith(Array(MAX_RETRIES + 1).fill(busy)), /returned 529: busy/);
  await assert.rejects(runWith([() => new Response('no', { status: 401 })]), /returned 401: no/);
});

test('retryDelay follows what the server asks', () => {
  const delay = (status: number, headers: Record<string, string> = {}, error = '', done = 0) =>
    retryDelay(new Response('', { status, headers }), error, done);
  assert.equal(delay(429, { 'retry-after': '7' }), 7000);
  assert.equal(delay(429, { 'retry-after-ms': '20', 'retry-after': '7' }), 20);
  assert.equal(delay(429, { 'retry-after': '3600' }), null);
  assert.equal(delay(503, { 'x-should-retry': 'false' }), null);
  assert.equal(delay(429, {}, '{"code":"insufficient_quota"}'), null);
  assert.equal(delay(400), null);
  assert.ok(delay(500)! <= 1000 && delay(500, {}, '', 2)! >= 3000);
  const inTwoSeconds = delay(503, { 'retry-after': new Date(Date.now() + 2000).toUTCString() });
  assert.ok(inTwoSeconds !== null && inTwoSeconds <= 2000);
});

test('a <think> tag quoted in the text stays text where the format has its own thinking', async () => {
  const text = 'The <think> tag opens it.';
  const { result } = await runWith(
    [
      () =>
        sse(
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
          { type: 'message_stop' },
        ),
    ],
    { ...provider, type: 'anthropic' },
  );
  assert.equal(result.text, text);
});

test('history: each call gets one result and an id of its own', () => {
  const at = { createdAt: '2026-01-01T00:00:00Z' };
  const turn = (id: string): MessageRecord =>
    ({ id, ...at, role: 'assistant', content: '', parts: [{ type: 'tool_use', id: 'c0', name: 'look', args: {} }] }) as any;
  const out = mapMessagesToChat([
    turn('m1'),
    { id: 'm2', ...at, role: 'tool', toolCallId: 'c0', content: 'one' } as any,
    turn('m3'),
    { id: 'm4', ...at, role: 'user', content: 'still there?' } as any,
  ]);
  assert.deepEqual(
    out.map((m) => [m.role, (m as any).tool_call_id ?? (m as any).tool_calls?.[0].id, m.content]),
    [
      ['assistant', 'c0', null],
      ['tool', 'c0', 'one'],
      ['assistant', 'c0_2', null],
      ['tool', 'c0_2', 'Error: interrupted'],
      ['user', undefined, 'still there?'],
    ],
  );
});
