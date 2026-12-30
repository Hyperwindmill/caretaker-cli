import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, __setFetch, __resetFetch } from './loop.js';
import { apiToolName } from './provider.js';
import { toResponsesInput } from './responses.js';
import { generateTitle } from './title.js';
import type { MessageRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';
import type { Tool } from './tools/index.js';

const agent: AgentConfig = {
  id: 'a1',
  name: 'test',
  systemPrompt: 'be brief',
  provider: 'p',
  model: 'gpt-test',
  allowedTools: [],
  maxTurns: 5,
};
const provider: ProviderConfig = {
  name: 'p',
  type: 'openai-responses',
  endpoint: 'https://api.openai.com',
  apiKey: 'k',
};
const grok: ProviderConfig = { ...provider, endpoint: 'https://api.grok.com/v1' };
const tool: Tool = {
  name: 'look at',
  description: 'looks',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
  execute: async (args) => ({ content: `saw ${(args as { path: string }).path}` }),
};

const sse = (...events: object[]): Response =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });
const completed = (usage?: object) => ({ type: 'response.completed', response: { status: 'completed', usage } });

const message = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  phase: 'commentary',
  status: 'completed',
  content: [{ type: 'output_text', text: 'Looking.' }],
};
const reasoning = {
  id: 'rs_1',
  type: 'reasoning',
  summary: [{ type: 'summary_text', text: 'hmm' }],
  encrypted_content: 'SECRET',
};
const call = {
  id: 'fc_1',
  type: 'function_call',
  call_id: 'call_1',
  name: apiToolName('look at'),
  arguments: '{"path":"a"}',
};

const step = (r: object = reasoning, streamedArgs = true) =>
  sse(
    { type: 'response.created', response: {} },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning' } },
    { type: 'response.reasoning_summary_part.added', output_index: 0, summary_index: 0 },
    { type: 'response.reasoning_summary_text.delta', output_index: 0, summary_index: 0, delta: 'hmm' },
    { type: 'response.output_item.done', output_index: 0, item: r },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message' } },
    { type: 'response.output_text.delta', output_index: 1, delta: 'Looking.' },
    { type: 'response.output_item.done', output_index: 1, item: message },
    ...(streamedArgs
      ? [
          { type: 'response.output_item.added', output_index: 2, item: { ...call, arguments: '' } },
          { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"path"' },
          { type: 'response.function_call_arguments.delta', output_index: 2, delta: ':"a"}' },
        ]
      : []),
    { type: 'response.output_item.done', output_index: 2, item: call },
    completed({
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 60, cache_write_tokens: 30 },
      output_tokens: 20,
      output_tokens_details: { reasoning_tokens: 12 },
    }),
  );
const answer = () => sse({ type: 'response.output_text.delta', output_index: 0, delta: 'done' }, completed());

async function runWith(responses: Array<() => Response>, prov = provider, model = agent.model) {
  const sent: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const saved: MessageRecord[] = [];
  let thought = '';
  __setFetch(async (url, init) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return responses[sent.length - 1]();
  });
  try {
    const result = await run(
      { agent: { ...agent, model }, provider: prov, tools: [tool], prompt: 'go', skipMemoryRecall: true },
      { onMessage: (m) => void saved.push(m), onThinking: (t) => (thought += t) },
    );
    return { result, sent, saved, thought };
  } finally {
    __resetFetch();
  }
}

test('responses: a tool run gives every item back unchanged and saves plain parts', async () => {
  const { result, sent, saved, thought } = await runWith([() => step(), answer]);
  assert.equal(result.text, 'Looking.done');
  assert.equal(thought, 'hmm');
  assert.deepEqual(result.usage, { input: 10, output: 20, cacheRead: 60, cacheWrite: 30, reasoning: 12 });

  const [first, second] = sent;
  assert.equal(first.url, 'https://api.openai.com/v1/responses');
  assert.equal(first.headers.Authorization, 'Bearer k');
  assert.equal(first.body.store, false);
  assert.deepEqual(first.body.tools, [
    {
      type: 'function',
      name: apiToolName('look at'),
      description: 'looks',
      parameters: tool.parameters,
      strict: false,
    },
  ]);
  const [system, user] = first.body.input;
  assert.equal(system.role, 'developer');
  assert.deepEqual(system.content[0].prompt_cache_breakpoint, { mode: 'explicit' });
  assert.deepEqual(user, { role: 'user', content: 'go' });

  assert.deepEqual(second.body.input, [
    ...first.body.input,
    reasoning,
    message,
    call,
    { type: 'function_call_output', call_id: 'call_1', output: 'saw a' },
  ]);
  assert.equal(second.body.prompt_cache_key, first.body.prompt_cache_key);
  assert.ok(!JSON.stringify(saved).includes('SECRET'));
  assert.deepEqual(saved[0].parts, [
    { type: 'thinking', text: 'hmm' },
    { type: 'text', text: 'Looking.' },
    { type: 'tool_use', id: 'call_1', name: 'look at', args: { path: 'a' } },
  ]);
});

test('responses: a call that arrives whole runs with its arguments (Grok)', async () => {
  const { sent } = await runWith([() => step(reasoning, false), answer], grok);
  assert.equal(sent[0].url, 'https://api.grok.com/v1/responses');
  assert.equal(sent[0].body.input[0].role, 'system');
  assert.equal(typeof sent[0].body.input[0].content, 'string');
  assert.equal(sent[1].body.input.at(-1).output, 'saw a');
});

test('responses: reasoning without its encrypted content is left out', async () => {
  const { sent } = await runWith([() => step({ ...reasoning, encrypted_content: undefined }), answer]);
  const { id: _m, ...plainMessage } = message;
  const { id: _c, ...plainCall } = call;
  assert.deepEqual(sent[1].body.input.slice(2, 4), [plainMessage, plainCall]);
});

test('responses: what a model refuses is left out, and not asked again', async () => {
  const no = (text: string) => () => new Response(text, { status: 400 });
  const { sent } = await runWith(
    [
      no("Unsupported parameter: 'reasoning.summary' is not supported with this model."),
      no("Unknown parameter: 'input[0].content[0].prompt_cache_breakpoint'."),
      () => step(),
      answer,
    ],
    provider,
    'gpt-old',
  );
  assert.ok(sent[0].body.reasoning);
  assert.equal(sent[1].body.reasoning, undefined);
  assert.ok(sent[1].body.input[0].content[0].prompt_cache_breakpoint);
  for (const s of sent.slice(2)) {
    assert.equal(s.body.reasoning, undefined);
    assert.equal(s.body.input[0].content[0].prompt_cache_breakpoint, undefined);
  }
  await assert.rejects(runWith([no('No tool output found')]), /returned 400/);
});

test('responses: failures fail the run, a cut answer says so, a refusal is shown', async () => {
  const failed = { type: 'response.failed', response: { error: { code: 'x', message: 'boom' } } };
  await assert.rejects(runWith([() => sse(failed)]), /p: boom/);
  await assert.rejects(runWith([() => sse({ type: 'error', message: 'bang' })]), /p: bang/);
  const cut = await runWith([
    () =>
      sse(
        { type: 'response.output_text.delta', output_index: 0, delta: 'half' },
        { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } },
      ),
  ]);
  assert.match(cut.result.text, /^half\n\n\[Answer cut off/);
  const no = await runWith([
    () => sse({ type: 'response.refusal.delta', output_index: 0, delta: 'I cannot.' }, completed()),
  ]);
  assert.equal(no.result.text, 'I cannot.');
});

test('toResponsesInput: a saved conversation, with images and ids of other providers', () => {
  const id = 'x'.repeat(80);
  const [user, said, asked, seen] = toResponsesInput([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'see' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
      ],
    },
    { role: 'assistant', content: 'ok', tool_calls: [{ id, type: 'function', function: { name: 'f', arguments: '' } }] },
    { role: 'tool', tool_call_id: id, content: 'r' },
  ]);
  assert.deepEqual(user.content, [
    { type: 'input_text', text: 'see' },
    { type: 'input_image', image_url: 'data:image/png;base64,AAA', detail: 'auto' },
  ]);
  assert.deepEqual(said, { role: 'assistant', content: 'ok' });
  assert.equal(asked.arguments, '{}');
  assert.ok(asked.call_id.length <= 64);
  assert.equal(seen.call_id, asked.call_id);
});

test('responses: titles', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({
      output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: 'A title' }] }],
    })) as typeof fetch;
  try {
    const title = await generateTitle({ agent, provider, firstUserPrompt: 'a', firstAssistantText: 'b' });
    assert.equal(title, 'A title');
  } finally {
    globalThis.fetch = realFetch;
  }
});
