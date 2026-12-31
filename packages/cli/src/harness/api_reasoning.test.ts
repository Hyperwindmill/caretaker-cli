import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { run, __setFetch, __resetFetch } from './loop.js';
import { __resetApiReasoning, usableLevel } from './api_reasoning.js';
import { __setReasoningOptionsForTesting } from './model_limits.js';
import { onReasoningChange, reasoningMenu } from './reasoning.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

const agentOf = (model: string): AgentConfig => ({
  id: 'a1',
  name: 'test',
  systemPrompt: '',
  provider: 'p',
  model,
  allowedTools: [],
  maxTurns: 3,
});
const providerOf = (type: ProviderConfig['type'], endpoint: string): ProviderConfig => ({ name: 'p', type, endpoint, apiKey: 'k' });

const realFetch = globalThis.fetch;
/** What the servers answer, by the end of the address; anything else is a 404. */
let answers: Record<string, unknown> = {};
let asked: string[] = [];

beforeEach(() => {
  __resetApiReasoning();
  answers = {};
  asked = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    const found = Object.entries(answers).find(([end]) => String(url).endsWith(end))?.[1];
    if (found instanceof Error) throw found;
    return found ? Response.json(found) : new Response('no', { status: 404 });
  }) as typeof fetch;
  __setReasoningOptionsForTesting(
    new Map([
      ['openai/gpt-x', [{ type: 'effort', values: ['none', 'low', 'high'] }]],
      ['xai/grok-x', [{ type: 'toggle' }, { type: 'effort', values: ['low', 'high', null] }]],
      ['xai/grok-x-multi-agent', [{ type: 'effort', values: ['low', 'high'] }]],
      ['google/gemini-x', [{ type: 'effort', values: ['minimal', 'high'] }]],
      ['google/gemini-budget', [{ type: 'toggle' }, { type: 'budget_tokens' }]],
      ['ollama-cloud/gemma', [{ type: 'toggle' }]],
      ['ollama-cloud/glm', [{ type: 'toggle' }, { type: 'effort', values: ['low', 'max'] }]],
    ]),
  );
});
afterEach(() => {
  globalThis.fetch = realFetch;
  __resetFetch();
  __setReasoningOptionsForTesting(new Map());
});

const levels = async (type: ProviderConfig['type'], endpoint: string, model: string) =>
  (await reasoningMenu(agentOf(model), providerOf(type, endpoint)))?.levels.map((l) => l.value);

test('OpenAI, Grok and Gemini: the levels of models.dev', async () => {
  assert.deepEqual(await levels('openai-responses', 'https://api.openai.com', 'gpt-x'), ['none', 'low', 'high']);
  assert.deepEqual(await levels('openai-responses', 'https://api.grok.com', 'grok-x'), ['low', 'high']);
  assert.deepEqual(await levels('openai', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-x'), ['minimal', 'high']);
  assert.equal(await levels('openai', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-budget'), undefined);
  assert.equal(await levels('openai-responses', 'https://api.grok.com', 'grok-x-multi-agent'), undefined);
  assert.equal(await levels('openai-responses', 'https://api.openai.com', 'unknown'), undefined);
  assert.deepEqual(asked, []);
});

test('Anthropic: the levels the API declares for the model', async () => {
  const yes = { supported: true };
  answers['/v1/models/claude-x'] = { capabilities: { effort: { ...yes, low: yes, high: yes, max: yes, xhigh: { supported: false }, medium: null } } };
  answers['/v1/models/claude-old'] = { capabilities: { effort: { supported: false } } };
  assert.deepEqual(await levels('anthropic', 'https://api.anthropic.com', 'claude-x'), ['low', 'high', 'max']);
  assert.equal(await levels('anthropic', 'https://api.anthropic.com', 'claude-old'), undefined);
  assert.equal(asked.length, 2);
});

test('OpenRouter: supported_efforts, null being all of them', async () => {
  answers['/api/v1/models'] = {
    data: [
      { id: 'a/some', reasoning: { supported_efforts: ['high', 'low'], default_effort: 'low' } },
      { id: 'a/all', reasoning: { supported_efforts: null, mandatory: true } },
      { id: 'a/budget', reasoning: { supports_max_tokens: true } },
      { id: 'a/plain' },
    ],
  };
  const at = 'https://openrouter.ai/api/v1';
  const menu = await reasoningMenu(agentOf('a/some:nitro'), providerOf('openai', at));
  assert.deepEqual([menu?.levels.map((l) => l.value), menu?.current], [['low', 'high'], 'low']);
  assert.deepEqual(await levels('openai', at, 'a/all'), ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(await levels('openai', at, 'a/budget'), undefined);
  assert.equal(await levels('openai', at, 'a/plain'), undefined);
});

test('Ollama: /api/show, else models.dev; any other server has no levels', async () => {
  const at = 'http://ollama.test:11434/v1';
  const show = (body: object) => {
    __resetApiReasoning();
    answers['/api/show'] = { model_info: {}, ...body };
  };
  show({ thinking: { values: ['low', 'medium'], default: 'medium' } });
  const menu = await reasoningMenu(agentOf('m'), providerOf('openai', at));
  assert.deepEqual([menu?.levels.map((l) => l.value), menu?.current], [['low', 'medium'], 'medium']);
  assert.deepEqual(asked, ['http://ollama.test:11434/api/show']);

  show({ thinking: { values: [true, false], default: true } });
  assert.deepEqual(await levels('anthropic', at, 'm'), ['off', 'on']);
  show({ thinking: { values: [false] } });
  assert.equal(await levels('openai', at, 'm'), undefined);
  show({ capabilities: ['completion', 'thinking'] });
  assert.deepEqual(await levels('openai', at, 'gemma:cloud'), ['off', 'on']);
  assert.deepEqual(await levels('openai', at, 'glm'), ['off', 'low', 'max']);
  show({ capabilities: ['completion'] });
  assert.equal(await levels('openai', at, 'gemma'), undefined);

  delete answers['/api/show'];
  __resetApiReasoning();
  assert.equal(await levels('openai', 'http://other.test', 'gemma'), undefined);
});

test('a level the model does not have is not sent, one that cannot be checked is', async () => {
  const openai = providerOf('openai-responses', 'https://api.openai.com');
  assert.equal(await usableLevel(agentOf('gpt-x'), openai, 'high'), 'high');
  assert.equal(await usableLevel(agentOf('gpt-x'), openai, 'max'), '');
  assert.equal(await usableLevel(agentOf('unknown'), openai, 'high'), '');
  assert.equal(await usableLevel(agentOf('m'), providerOf('openai', 'http://other.test'), 'high'), '');
  answers['/api/show'] = new Error('unreachable');
  assert.equal(await usableLevel(agentOf('m'), providerOf('openai', 'http://down.test'), 'high'), 'high');
});

const sse = (...events: (object | string)[]) =>
  new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''), { status: 200 });
const chatAnswer = () => sse({ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] }, '[DONE]');
const responsesAnswer = () =>
  sse({ type: 'response.output_text.delta', delta: 'hi' }, { type: 'response.completed', response: { status: 'completed' } });
const anthropicAnswer = () =>
  sse(
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'hi' } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    { type: 'message_stop' },
  );

/** The bodies sent by a run, whose first requests get `first`. */
async function sent(provider: ProviderConfig, model: string, reasoning: string, answer: () => Response, ...first: Response[]) {
  const bodies: any[] = [];
  __setFetch(async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return first.shift() ?? answer();
  });
  const res = await run({ agent: agentOf(model), provider, tools: [], prompt: 'hello', reasoning, skipMemoryRecall: true });
  assert.equal(res.text, 'hi');
  return bodies;
}

test('each format writes the level in its own field', async () => {
  answers['/api/show'] = { thinking: { values: [true, false] } };
  answers['/api/v1/models'] = { data: [{ id: 'a/m', reasoning: { supported_efforts: ['high'] } }] };
  answers['/v1/models/claude-x'] = { capabilities: { effort: { supported: true, max: { supported: true } } } };

  const ollama = 'http://ollama.test';
  assert.equal((await sent(providerOf('openai', ollama), 'm', 'on', chatAnswer))[0].reasoning_effort, 'high');
  assert.equal((await sent(providerOf('openai', ollama), 'm', 'off', chatAnswer))[0].reasoning_effort, 'none');
  assert.ok(!('reasoning_effort' in (await sent(providerOf('openai', ollama), 'm', '', chatAnswer))[0]));
  assert.deepEqual((await sent(providerOf('anthropic', ollama), 'm', 'off', anthropicAnswer))[0].thinking, { type: 'disabled' });

  const [router] = await sent(providerOf('openai', 'https://openrouter.ai/api/v1'), 'a/m', 'high', chatAnswer);
  assert.deepEqual([router.reasoning, 'reasoning_effort' in router], [{ effort: 'high' }, false]);

  const [responses] = await sent(providerOf('openai-responses', 'https://api.openai.com'), 'gpt-x', 'low', responsesAnswer);
  assert.deepEqual(responses.reasoning, { summary: 'auto', effort: 'low' });

  const [claude] = await sent(providerOf('anthropic', 'https://api.anthropic.com'), 'claude-x', 'max', anthropicAnswer);
  assert.deepEqual([claude.output_config, claude.thinking.type], [{ effort: 'max' }, 'adaptive']);
});

test('a level the API refuses is dropped alone, and not offered again', async () => {
  const openai = providerOf('openai-responses', 'https://api.openai.com');
  const changed: string[] = [];
  const stop = onReasoningChange((id) => changed.push(id));
  const refusal = Response.json(
    { error: { message: "Unsupported value: 'high' is not supported with this model.", param: 'reasoning.effort' } },
    { status: 400 },
  );
  const bodies = await sent(openai, 'gpt-x', 'high', responsesAnswer, refusal);
  stop();
  // The summary stays: only the level was refused.
  assert.deepEqual(bodies.map((b) => b.reasoning), [{ summary: 'auto', effort: 'high' }, { summary: 'auto' }]);
  assert.deepEqual(changed, ['a1']);
  assert.deepEqual(await levels('openai-responses', 'https://api.openai.com', 'gpt-x'), ['none', 'low']);
  assert.deepEqual((await sent(openai, 'gpt-x', 'high', responsesAnswer)).map((b) => b.reasoning), [{ summary: 'auto' }]);
});
