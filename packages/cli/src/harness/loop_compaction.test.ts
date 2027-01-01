import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, __resetFetch, __setFetch, type CompactionState, type RunOptions } from './loop.js';
import { bashTool } from './tools/builtin/bash.js';
import { clearFailures } from './compaction.js';
import { assistantMessage, toolMessage, userMessage } from '../session/store.js';
import type { MessageRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

const agent: AgentConfig = {
  id: 'a1',
  name: 'test',
  systemPrompt: '',
  provider: 'p',
  model: 'nobody-knows',
  allowedTools: [],
  maxTurns: 5,
  compaction: { mode: 'tokens', value: 30_000 },
};
const provider: ProviderConfig = { name: 'p', endpoint: 'http://127.0.0.1:9' };
const K = 'x'.repeat(4_000);

let home: string | undefined;
beforeEach(() => {
  home = process.env.CARETAKER_HOME;
  process.env.CARETAKER_HOME = mkdtempSync(join(tmpdir(), 'ct-compact-'));
  clearFailures('s1');
});
afterEach(() => {
  if (home === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = home;
  __resetFetch();
});

const sse = (delta: object, usage = { prompt_tokens: 100, completion_tokens: 5 }) =>
  new Response(
    [{ choices: [{ delta, finish_reason: null }] }, { choices: [{ finish_reason: 'stop' }], usage }]
      .map((e) => `data: ${JSON.stringify(e)}\n\n`)
      .join('') + 'data: [DONE]\n\n',
    { status: 200 },
  );
const answer = (content: string) => sse({ content });

/** Each request is answered by the next of `replies`; the bodies are kept. */
function server(...replies: Array<() => Response>) {
  const bodies: any[] = [];
  __setFetch(async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    const reply = replies.shift();
    if (!reply) throw new Error('one request too many');
    return reply();
  });
  return bodies;
}

const talk = (n: number): MessageRecord[] =>
  Array.from({ length: n }, (_, i) => [
    userMessage(`question ${i}`),
    assistantMessage([{ type: 'text', text: K.repeat(2) }]),
  ]).flat();

async function go(options: Partial<RunOptions>) {
  const saved: MessageRecord[] = [];
  const states: CompactionState[] = [];
  const result = await run(
    { agent, provider, tools: [], prompt: 'now this', sessionId: 's1', ...options },
    { onMessage: (m) => void saved.push(m), onCompaction: (s) => states.push(s) },
  );
  return { result, saved, states, roles: saved.map((m) => m.role) };
}

test('a long conversation is summed up before the answer', async () => {
  const bodies = server(
    () => answer('THE NOTE'),
    () => answer('hi'),
  );
  const history = talk(20);
  const { result, saved, states, roles } = await go({ history });
  assert.equal(result.text, 'hi');
  assert.deepEqual(roles, ['compaction', 'assistant']);
  assert.deepEqual(states, [{ state: 'started' }]);
  // The note is asked with the same conversation, so that the cache holds.
  const first = bodies[0].messages;
  assert.equal(first[1].content, 'question 0');
  assert.match(first.at(-1).content, /^now this\n\n.*about to be shortened/s);
  const second = JSON.stringify(bodies[1].messages);
  assert.match(second, /THE NOTE/);
  assert.ok(second.length < JSON.stringify(first).length / 2);
  assert.equal(bodies[1].messages.at(-1).content, 'now this');
  // The next turn sends the same conversation again.
  const next = server(() => answer('more'));
  await go({ history: [...history, userMessage('now this'), ...saved], prompt: 'and then' });
  assert.deepEqual(next[0].messages.slice(1, bodies[1].messages.length), bodies[1].messages.slice(1));
});

test('old results are left out without asking the model', async () => {
  const calls = Array.from({ length: 35 }, (_, i) => [
    assistantMessage([{ type: 'tool_use', id: `c${i}`, name: 'bash', args: {} }]),
    toolMessage(`c${i}`, K),
  ]).flat();
  const bodies = server(() => answer('hi'));
  const { saved, states } = await go({ history: [userMessage('a'), ...calls, assistantMessage([{ type: 'text', text: 'ok' }])] });
  assert.equal(saved[0]!.compaction!.kind, 'light');
  assert.deepEqual(states, []);
  assert.match(JSON.stringify(bodies[0].messages), /removed to save space/);
});

test('a model that goes on with the work is asked with the conversation as a text', async () => {
  const tool = { tool_calls: [{ index: 0, id: 'x', function: { name: 'bash', arguments: '{}' } }] };
  const bodies = server(
    () => sse(tool),
    () => answer('THE NOTE'),
    () => answer('hi'),
  );
  const { saved } = await go({ history: talk(20) });
  assert.match(saved[0]!.content, /THE NOTE/);
  assert.equal(bodies[1].messages.length, 2);
  assert.equal(bodies[1].tools, undefined);
});

test('without the note the run goes on, and after three times it gives up', async () => {
  const fail = () => new Response('bad', { status: 400 });
  for (const stopped of [false, false, true]) {
    server(fail, () => answer('hi'));
    const { result, states, roles } = await go({ history: talk(20) });
    assert.equal(result.text, 'hi');
    assert.deepEqual(roles, ['assistant']);
    assert.equal((states[1] as any).stopped, stopped);
  }
  server(() => answer('hi'));
  assert.deepEqual((await go({ history: talk(20) })).states, []);
});

test('a refusal for the length compacts and sends again', async () => {
  const bodies = server(
    () => new Response('maximum context length is 8192 tokens', { status: 400 }),
    () => answer('THE NOTE'),
    () => answer('hi'),
  );
  const { result, roles } = await go({ agent: { ...agent, compaction: { mode: 'tokens', value: 500_000 } }, history: talk(20) });
  assert.equal(result.text, 'hi');
  assert.deepEqual(roles, ['compaction', 'assistant']);
  assert.equal(bodies.length, 3);
});

test('turned off, nothing is done and the refusal is told', async () => {
  server(() => new Response('maximum context length is 8192 tokens', { status: 400 }));
  await assert.rejects(go({ agent: { ...agent, compaction: { mode: 'off' } }, history: talk(20) }), /maximum context length/);
});

test('asked by the user, it only compacts, even when turned off', async () => {
  const bodies = server(() => answer('THE NOTE'));
  const { roles, result } = await go({
    agent: { ...agent, compaction: { mode: 'off' } },
    history: talk(20),
    compact: { focus: 'the port number' },
  });
  assert.equal(result.stop, 'done');
  assert.deepEqual(roles, ['compaction']);
  assert.match(bodies[0].messages.at(-1).content, /the port number/);
  assert.doesNotMatch(JSON.stringify(bodies[0]), /now this/);
  server();
  assert.deepEqual((await go({ history: talk(1), compact: {} })).states, [{ state: 'nothing' }]);
});

test('only a compacted conversation can be read as it was, also in the run that compacts it', async () => {
  const names = (body: any) => (body.tools ?? []).map((t: any) => t.function.name);
  const read = { tool_calls: [{ index: 0, id: 'r', function: { name: 'read_conversation', arguments: '{"search":"question 3"}' } }] };
  const bodies = server(
    () => answer('THE NOTE'),
    () => sse(read),
    () => answer('hi'),
  );
  const { saved, roles } = await go({ history: talk(20) });
  assert.deepEqual(names(bodies[0]), []);
  assert.deepEqual(names(bodies[1]), ['read_conversation']);
  assert.match(JSON.stringify(bodies[1].messages), /If you have the tool read_conversation/);
  assert.deepEqual(roles, ['compaction', 'assistant', 'tool', 'assistant']);
  assert.match(saved[2]!.content, /#6 .* user: question 3/);
  const short = server(() => answer('hi'));
  await go({ history: talk(1) });
  assert.deepEqual(names(short[0]), []);
});

test('a chat in Docker is summed up, and its commands still go to the container', async () => {
  const docker: AgentConfig = { ...agent, allowedTools: ['bash'], chatDocker: { enabled: true, image: 'x' } };
  const bodies = server(
    () => answer('THE NOTE'),
    () => sse({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'bash', arguments: '{"command":"echo on-the-host"}' } }] }),
    () => answer('done'),
  );
  const asked: string[] = [];
  const containerSetup = {
    note: 'IN A CONTAINER',
    prepare: async (dir: string): Promise<void> => {
      asked.push(dir);
      throw new Error('no container today');
    },
  };
  const { saved, roles } = await go({ agent: docker, tools: [bashTool], history: talk(20), containerSetup, dockerContainer: 'c', workingDir: '/tmp' });
  assert.deepEqual(roles, ['compaction', 'assistant', 'tool', 'assistant']);
  assert.deepEqual(asked, ['/tmp']);
  const result = saved.find((m) => m.role === 'tool')!.content;
  assert.match(result, /no container today/);
  assert.doesNotMatch(result, /on-the-host/);
  for (const body of bodies) assert.match(JSON.stringify(body.messages[0]), /IN A CONTAINER/);
});
