import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, __setFetch, __resetFetch } from './loop.js';
import { toAnthropicMessages } from './anthropic.js';
import { apiToolName, toolNameFrom } from './provider.js';
import { apiUrl, wireFor } from './wire.js';
import type { MessageRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';
import type { Tool } from './tools/index.js';

const agent: AgentConfig = {
  id: 'a1',
  name: 'test',
  systemPrompt: 'be brief',
  provider: 'p',
  model: 'claude-test',
  allowedTools: [],
  maxTurns: 5,
};
const provider: ProviderConfig = {
  name: 'p',
  type: 'anthropic',
  endpoint: 'https://api.anthropic.com',
  apiKey: 'k',
};
const tool: Tool = {
  name: 'look',
  description: 'looks',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
  execute: async (args) => ({ content: `saw ${(args as { path: string }).path}` }),
};

const sse = (events: object[]): Response =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });

const text = (t: string) =>
  sse([
    { type: 'message_start', message: { usage: { input_tokens: 5, cache_read_input_tokens: 90, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'ping' },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ]);

const thinkAndCall = () =>
  sse([
    { type: 'message_start', message: { usage: { input_tokens: 10, cache_creation_input_tokens: 80 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'look', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"pa' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'th":"a"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ]);

type Sent = { url: string; headers: Record<string, string>; body: any };

async function withResponses<T>(responses: Array<() => Response>, fn: (sent: Sent[]) => Promise<T>): Promise<T> {
  const sent: Sent[] = [];
  __setFetch(async (url, init) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return responses[sent.length - 1]();
  });
  try {
    return await fn(sent);
  } finally {
    __resetFetch();
  }
}

test('anthropic: a tool run gives the signed thinking back and saves plain parts', async () => {
  await withResponses([thinkAndCall, () => text('done')], async (sent) => {
    const saved: MessageRecord[] = [];
    let thought = '';
    const result = await run(
      { agent, provider, tools: [tool], prompt: 'go', skipMemoryRecall: true },
      { onMessage: (m) => void saved.push(m), onThinking: (t) => (thought += t) },
    );
    assert.equal(result.text, 'done');
    assert.equal(thought, 'hmm');
    assert.deepEqual(result.usage, { input: 15, output: 27, cacheRead: 90, cacheWrite: 80, reasoning: 0 });

    const [first, second] = sent;
    assert.equal(first.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(first.headers['x-api-key'], 'k');
    assert.equal(first.headers.Authorization, undefined);
    assert.ok(first.body.max_tokens > 0);
    assert.deepEqual(first.body.tools, [{ name: 'look', description: 'looks', input_schema: tool.parameters }]);
    assert.deepEqual(first.body.system[0].cache_control, { type: 'ephemeral' });
    assert.deepEqual(first.body.messages, [
      { role: 'user', content: [{ type: 'text', text: 'go', cache_control: { type: 'ephemeral' } }] },
    ]);

    // Byte-identical prefix: neither the cache nor the signatures survive a change.
    assert.deepEqual(second.body.system, first.body.system);
    assert.deepEqual(second.body.messages, [
      { role: 'user', content: [{ type: 'text', text: 'go' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'hmm', signature: 'SIG' },
          { type: 'tool_use', id: 't1', name: 'look', input: { path: 'a' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'saw a', cache_control: { type: 'ephemeral' } },
        ],
      },
    ]);

    assert.ok(!JSON.stringify(saved).includes('SIG'));
    assert.deepEqual(saved[0].parts, [
      { type: 'thinking', text: 'hmm' },
      { type: 'tool_use', id: 't1', name: 'look', args: { path: 'a' } },
    ]);
  });
});

test('anthropic: what changes at every turn stays out of the cached system block', async () => {
  await withResponses([() => text('ok')], async (sent) => {
    await run({ agent, provider, tools: [], prompt: 'go', skipMemoryRecall: true, pluginInstructions: 'EXTRA' });
    const { system } = sent[0].body;
    assert.equal(system.length, 2);
    assert.ok(!system[0].text.includes('EXTRA'));
    assert.ok(system[1].text.includes('EXTRA'));
    assert.equal(system[1].cache_control, undefined);
  });
});

test('anthropic: a model without adaptive thinking is asked again without it, once', async () => {
  const refuse = () =>
    new Response('{"error":{"message":"adaptive thinking is not supported on this model"}}', { status: 400 });
  const old = { ...agent, model: 'claude-old' };
  await withResponses([refuse, () => text('a'), () => text('b')], async (sent) => {
    await run({ agent: old, provider, tools: [], prompt: 'go', skipMemoryRecall: true });
    await run({ agent: old, provider, tools: [], prompt: 'go', skipMemoryRecall: true });
    assert.deepEqual(
      sent.map((s) => 'thinking' in s.body),
      [true, false, false],
    );
  });
});

test('anthropic: a refusal and an error in the stream fail the run', async () => {
  const refusal = () =>
    sse([
      { type: 'message_start', message: {} },
      { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { explanation: 'policy' } } },
      { type: 'message_stop' },
    ]);
  const broken = () => sse([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]);
  await withResponses([refusal, broken], async () => {
    const go = () => run({ agent, provider, tools: [], prompt: 'go', skipMemoryRecall: true });
    await assert.rejects(go, /declined to answer: policy/);
    await assert.rejects(go, /Overloaded/);
  });
});

test('anthropic: another host also gets the key as a bearer token', () => {
  const headers = wireFor('anthropic').headers({ endpoint: 'https://ollama.com', apiKey: 'k' });
  assert.equal(headers.Authorization, 'Bearer k');
});

test('toAnthropicMessages: results and what the user says next are one message', () => {
  const call = (id: string) => ({ id, type: 'function' as const, function: { name: 'a.b', arguments: '{bad' } });
  const out = toAnthropicMessages([
    { role: 'assistant', content: 'note' },
    { role: 'assistant', content: null, tool_calls: [call('a:1'), call('b')] },
    { role: 'tool', tool_call_id: 'a:1', content: '1' },
    { role: 'tool', tool_call_id: 'b', content: '2' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Attachment from tool:' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
      ],
    },
  ]);
  // It must start with the user.
  assert.deepEqual(
    out.map((m) => m.role),
    ['user', 'assistant', 'user'],
  );
  assert.deepEqual(out[1].content[1], { type: 'tool_use', id: 'a_1', name: apiToolName('a.b'), input: {} });
  assert.deepEqual(out[2].content, [
    { type: 'tool_result', tool_use_id: 'a_1', content: '1' },
    { type: 'tool_result', tool_use_id: 'b', content: '2' },
    { type: 'text', text: 'Attachment from tool:' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } },
  ]);
});

test('apiToolName: valid names stay, others become valid and are found again', () => {
  assert.equal(apiToolName('mcp__x__read-1'), 'mcp__x__read-1');
  const names = ['a.b', 'a b', 'x'.repeat(130)];
  const tools = names.map((name) => ({ type: 'function' as const, function: { name, description: '', parameters: {} } }));
  assert.equal(new Set(names.map(apiToolName)).size, 3);
  for (const name of names) {
    assert.match(apiToolName(name), /^[a-zA-Z0-9_-]{1,128}$/);
    assert.equal(toolNameFrom(apiToolName(name), tools), name);
  }
});

test('apiUrl accepts a base URL with or without /v1', () => {
  for (const base of ['http://x', 'http://x/', 'http://x/v1', 'http://x/v1/']) {
    assert.equal(apiUrl(base, '/models'), 'http://x/v1/models');
  }
  assert.equal(apiUrl('https://openrouter.ai/api', '/models'), 'https://openrouter.ai/api/v1/models');
  const google = 'https://generativelanguage.googleapis.com/v1beta/openai';
  assert.equal(apiUrl(`${google}/`, '/models'), `${google}/models`);
});
