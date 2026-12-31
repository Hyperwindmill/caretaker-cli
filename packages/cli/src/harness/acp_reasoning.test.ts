import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.CARETAKER_HOME = mkdtempSync(path.join(os.tmpdir(), 'ct-acpreasoning-'));

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { agent as acpAgent, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk/unstable';
import { WebSessionController } from '../cli/web/server.js';
import { createSession, readSession, updateSessionReasoning } from '../session/store.js';
import type { AgentConfig, ProviderConfig } from '../types.js';
import { __resetConnector, __setConnector, __shutdownAcpPool } from './acp_pool.js';
import { openAcpJudge, runAcp } from './acp_runner.js';
import { run } from './loop.js';
import { modelReasoning, onReasoningChange, reasoningMenu } from './reasoning.js';

const provider: ProviderConfig = { name: 'fake agent', type: 'acp', endpoint: '', command: 'fake' };
const agentWith = (model: string, id: string): AgentConfig => ({
  id, name: 'A', systemPrompt: '', provider: provider.name, model, allowedTools: [], maxTurns: 30,
});

const LEVELS: Record<string, string[]> = { neon: ['low', 'high', 'xhigh'], pro: ['low', 'high'], haiku: [] };
const select = (id: string, category: string, currentValue: string, values: string[]) => ({
  id, name: id, category, type: 'select' as const, currentValue, options: values.map((value) => ({ value, name: value })),
});

/** An agent on `neon` at `high`, whose model gives the level back to `high`. */
function fakeAgent(opts: { refuses?: string; during?: (move: (level: string, model?: string) => Promise<void>) => Promise<void> } = {}) {
  const set: string[] = [];
  const now = { model: 'neon', level: 'high' };
  const options = () => ({
    configOptions: [
      select('model', 'model', now.model, Object.keys(LEVELS)),
      ...(LEVELS[now.model].length ? [select('effort', 'thought_level', now.level, LEVELS[now.model])] : []),
    ],
  });
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest('session/new', () => ({ sessionId: 's1', ...options() }))
    .onRequest('session/set_config_option', (ctx: any) => {
      const { configId, value } = ctx.params;
      set.push(value);
      if (value === opts.refuses) throw new RequestError(-32602, 'Invalid params');
      if (configId === 'model') Object.assign(now, { model: value, level: 'high' });
      else now.level = value;
      return options();
    })
    .onRequest('session/prompt', async (ctx: any) => {
      await opts.during?.(async (level, model = now.model) => {
        Object.assign(now, { level, model });
        await ctx.client.notify('session/update', { sessionId: 's1', update: { sessionUpdate: 'config_option_update', ...options() } });
      });
      return { stopReason: 'end_turn' };
    });
  __setConnector((_p, client) => {
    const conn = client.connect(app);
    return { conn, kill: () => conn.close() };
  });
  return set;
}

const turn = (agent: AgentConfig, reasoning?: string, sessionId = 'chat') =>
  runAcp({ agent, provider, tools: [], prompt: 'x', sessionId, reasoning });

const values = async (agent: AgentConfig, sessionId?: string) => {
  const menu = await reasoningMenu(agent, provider, sessionId);
  return menu && [menu.current, ...menu.levels.map((l) => l.value)];
};

afterEach(() => {
  __shutdownAcpPool();
  __resetConnector();
});

test('automatic sends nothing; the levels are then offered to new chats, per model', async () => {
  const set = fakeAgent();
  assert.equal(await values(agentWith('', 'a1')), null);
  await turn(agentWith('', 'a1'));
  assert.deepEqual(set, []);
  assert.deepEqual(await values(agentWith('', 'a1')), ['high', 'low', 'high', 'xhigh']);
  assert.equal(await values(agentWith('pro', 'a1')), null);
  await turn(agentWith('pro', 'a1'));
  assert.deepEqual(await values(agentWith('pro', 'a1')), ['high', 'low', 'high']);
});

test('a level counts from the next message, and automatic gives back the first', async () => {
  const set = fakeAgent();
  const agent = agentWith('', 'a2');
  await turn(agent, 'low');
  await turn(agent, 'low');
  assert.deepEqual(await values(agent, 'chat'), ['low', 'low', 'high', 'xhigh']);
  // What the agent does on its own, for the chats still to come.
  assert.deepEqual(await values(agent), ['high', 'low', 'high', 'xhigh']);
  await turn(agent, '');
  assert.deepEqual(set, ['low', 'high']);
});

test('a level the model does not have is not sent, and counts again with one that has it', async () => {
  const set = fakeAgent();
  await turn(agentWith('', 'a3'), 'xhigh');
  await turn(agentWith('pro', 'a3'), 'xhigh');
  assert.deepEqual(set, ['xhigh', 'pro']);
  await turn(agentWith('haiku', 'a3'), 'xhigh');
  assert.equal(await values(agentWith('haiku', 'a3'), 'chat'), null);
  await turn(agentWith('neon', 'a3'), 'xhigh');
  assert.deepEqual(set, ['xhigh', 'pro', 'haiku', 'neon', 'xhigh']);
});

test('after a change of model the level is set again', async () => {
  const set = fakeAgent();
  await turn(agentWith('', 'a4'), 'low');
  await turn(agentWith('pro', 'a4'), 'low');
  assert.deepEqual(set, ['low', 'pro', 'low']);
});

test('a level the agent refuses stops nothing and is no longer offered', async () => {
  const set = fakeAgent({ refuses: 'xhigh' });
  const agent = agentWith('', 'a5');
  assert.equal((await turn(agent, 'xhigh')).stop, 'done');
  await turn(agent, 'xhigh');
  assert.deepEqual(set, ['xhigh']);
  assert.deepEqual(await values(agent, 'chat'), ['high', 'low', 'high']);
});

test('a level changed by the agent itself becomes the one of the conversation', async () => {
  let told = 0;
  const stop = onReasoningChange(() => void told++);
  const set = fakeAgent({ during: (move) => move('high') });
  const agent = agentWith('', 'a6');
  const { id } = await createSession({ agentId: agent.id, title: 't', reasoning: 'low' });
  await turn(agent, 'low', id);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await readSession(agent.id, id)).meta.reasoning, 'high');
  assert.ok(told >= 2);
  await turn(agent, 'high', id);
  assert.deepEqual(set, ['low']);
  stop();
});

test('but not over what the user chose meanwhile, nor when the agent changed model', async () => {
  const agent = agentWith('', 'a7');
  const { id } = await createSession({ agentId: agent.id, title: 't', reasoning: 'low' });
  fakeAgent({
    during: async (move) => {
      await updateSessionReasoning({ agentId: agent.id, id }, 'xhigh');
      await move('high');
    },
  });
  await turn(agent, 'low', id);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await readSession(agent.id, id)).meta.reasoning, 'xhigh');
  __shutdownAcpPool();

  fakeAgent({ during: (move) => move('high', 'pro') });
  await turn(agent, 'xhigh', id);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await readSession(agent.id, id)).meta.reasoning, 'xhigh');
});

test('the chat saves the level with the conversation and uses it at every turn', async () => {
  const set = fakeAgent();
  const agent = agentWith('', 'a8');
  let id = '';
  const failed: string[] = [];
  const cb = {
    onChunk() {}, onThinking() {}, onToolCall() {}, onToolResult() {}, onDone() {},
    askConfirm: async () => 'reject' as const,
    onError: (message: string) => void failed.push(message),
    onSessionCreated: (sessionId: string) => void (id = sessionId),
  };
  const chat = new WebSessionController({ agent, provider, tools: [], workingDir: '' });
  await chat.start('hi', cb, undefined, false, {}, undefined, 'low');
  assert.equal((await readSession(agent.id, id)).meta.reasoning, 'low');
  await updateSessionReasoning({ agentId: agent.id, id }, 'xhigh');
  await chat.start('again', cb);
  assert.deepEqual(failed, []);
  assert.deepEqual(set, ['low', 'xhigh']);
});

test("the agent's default counts where nothing was chosen, automatic included among the choices", async () => {
  const set = fakeAgent();
  const agent = { ...agentWith('', 'a9'), reasoning: 'low' };
  const go = (reasoning?: string) => run({ agent, provider, tools: [], prompt: 'x', sessionId: 'chat', reasoning });
  await go();
  await go('xhigh');
  await go('');
  assert.deepEqual(set, ['low', 'xhigh', 'high']);
});

test('a level changed by the agent is saved also in a chat that was on the default', async () => {
  fakeAgent({ during: (move) => move('high') });
  const agent = { ...agentWith('', 'a10'), reasoning: 'low' };
  const { id } = await createSession({ agentId: agent.id, title: 't' });
  await run({ agent, provider, tools: [], prompt: 'x', sessionId: id });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await readSession(agent.id, id)).meta.reasoning, 'high');
});

test("the agent's form reads the levels of a model without a message, and new chats have them", async () => {
  const set = fakeAgent();
  assert.deepEqual((await modelReasoning(provider, 'pro'))?.levels.map((l) => l.value), ['low', 'high']);
  assert.deepEqual(set, ['pro']);
  assert.deepEqual(await values(agentWith('pro', 'never used')), ['high', 'low', 'high']);
  fakeAgent();
  assert.equal(await modelReasoning(provider, 'haiku'), null);
  assert.equal(await modelReasoning(provider, 'not there'), null);
});

test('an agent that supervises works at its default', async () => {
  const set = fakeAgent();
  const handle = await openAcpJudge({ ...agentWith('pro', 'a11'), reasoning: 'low' }, provider, os.tmpdir(), new AbortController().signal);
  handle.conn.close();
  assert.deepEqual(set, ['pro', 'low']);
});
