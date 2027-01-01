import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { contextWindow, __resetContextWindows } from './context_window.js';
import { __setWindowsForTesting } from './model_limits.js';

const realFetch = globalThis.fetch;
let answers: Record<string, unknown> = {};
let asked: string[] = [];

beforeEach(() => {
  answers = {};
  asked = [];
  __resetContextWindows();
  __setWindowsForTesting(
    { 'ollama-cloud': { glm: 1_000_000 }, openai: { gpt: 400_000 }, host: { glm: 32_768 }, x: { glm: 1_000_000 } },
    { host: 'api.host.test' },
  );
  globalThis.fetch = (async (url: string) => {
    const path = new URL(url).pathname;
    asked.push(path);
    return path in answers ? Response.json(answers[path]) : new Response('', { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const at = (endpoint: string, model: string, type: 'openai' | 'anthropic' | 'acp' = 'openai') =>
  contextWindow({ type, endpoint, apiKey: 'k' }, model);

test('Anthropic and OpenRouter say it themselves', async () => {
  answers['/v1/models/claude-x'] = { max_input_tokens: 900_000 };
  assert.equal(await at('https://api.anthropic.com', 'claude-x', 'anthropic'), 900_000);
  answers['/api/v1/models'] = { data: [{ id: 'a/b', context_length: 200_000, top_provider: { context_length: 131_072 } }] };
  assert.equal(await at('https://openrouter.ai/api/v1', 'a/b:nitro'), 131_072);
});

test('OpenAI comes from models.dev, and is asked once', async () => {
  assert.equal(await at('https://api.openai.com', 'gpt'), 400_000);
  assert.deepEqual(asked, []);
});

test('a local Ollama: the room it gave the model, not the most the model can take', async () => {
  const model_info = { 'general.architecture': 'gemma', 'gemma.context_length': 262_144 };
  const local = 'http://localhost:11434/v1';
  answers['/api/show'] = { model_info };
  answers['/api/ps'] = { models: [{ name: 'gemma:latest', context_length: 4096 }] };
  assert.equal(await at(local, 'gemma'), 4096);
  __resetContextWindows();
  answers['/api/ps'] = { models: [] };
  assert.equal(await at(local, 'gemma'), 262_144);
  __resetContextWindows();
  answers['/api/show'] = { model_info, parameters: 'temperature 0.7\nnum_ctx 8192' };
  assert.equal(await at(local, 'gemma'), 8192);
});

test("Ollama's cloud gives the model's own, and models.dev when it does not say", async () => {
  answers['/api/show'] = { model_info: { 'glm.context_length': 1_048_576 } };
  answers['/api/ps'] = { models: [{ name: 'glm:cloud', context_length: 4096 }] };
  assert.equal(await at('http://localhost:11434', 'glm:cloud'), 1_048_576);
  answers['/api/show'] = { model_info: {} };
  assert.equal(await at('https://ollama.com/v1', 'glm'), 1_000_000);
});

test('any other server: its own list, then models.dev for that server', async () => {
  answers['/v1/models'] = { data: [{ id: 'm', max_model_len: 40_960 }] };
  assert.equal(await at('http://vllm.test/v1', 'm'), 40_960);
  assert.equal(await at('https://api.host.test/v1', 'glm'), 32_768);
  assert.equal(await at('https://other.test/v1', 'glm'), 1_000_000);
  assert.equal(await at('https://other.test/v1', 'unknown'), null);
});

test('a server that is down leaves models.dev; an ACP agent has no window here', async () => {
  globalThis.fetch = (async () => {
    throw new Error('down');
  }) as typeof fetch;
  assert.equal(await at('http://down.test', 'glm'), 1_000_000);
  assert.equal(await at('', 'glm', 'acp'), null);
});
