import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.CARETAKER_HOME = mkdtempSync(path.join(os.tmpdir(), 'ct-acpmodels-'));

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { agent as acpAgent, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk/unstable';
import { modelInUse, modelsOf } from './acp_models.js';
import { __resetConnector, __setConnector, __shutdownAcpPool } from './acp_pool.js';
import { fetchProviderModels } from './models.js';
import { runAcp } from './acp_runner.js';
import type { MessageRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

const provider: ProviderConfig = { name: 'fake agent', type: 'acp', endpoint: '', command: 'fake' };
const agentWith = (model: string): AgentConfig => ({
  id: 'ag1', name: 'A', systemPrompt: '', provider: provider.name, model, allowedTools: [], maxTurns: 30,
});

const option = (currentValue: string) => ({
  configOptions: [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select' as const,
      currentValue,
      options: [{ value: 'neon', name: 'Gemini Neon' }, { value: 'carbon', name: 'Gemini Carbon' }],
    },
  ],
});

/** An agent on `neon`; `during` runs in each prompt. */
function fakeAgent(opts: { says?: boolean; auth?: boolean; during?: (ctx: any) => Promise<void> } = {}) {
  const set: string[] = [];
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest('session/new', () => {
      if (opts.auth) throw new RequestError(-32000, 'Authentication required');
      return { sessionId: 's1', ...(opts.says === false ? {} : option('neon')) };
    })
    .onRequest('session/set_config_option', (ctx: any) => {
      set.push(ctx.params.value);
      return option(ctx.params.value);
    })
    .onRequest('session/prompt', async (ctx: any) => {
      await opts.during?.(ctx);
      await ctx.client.notify('session/update', {
        sessionId: 's1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } },
      });
      return { stopReason: 'end_turn' };
    });
  __setConnector((_p, client) => {
    const conn = client.connect(app);
    return { conn, kill: () => conn.close() };
  });
  return set;
}

async function turn(model: string, sessionId?: string) {
  const told: string[] = [];
  const thoughts: string[] = [];
  const records: MessageRecord[] = [];
  await runAcp(
    { agent: agentWith(model), provider, tools: [], prompt: 'x', sessionId },
    {
      onModel: (m) => told.push(m),
      onThinking: (t) => thoughts.push(t),
      onMessage: (m) => void records.push(m),
    },
  );
  return { told, thoughts, wrote: records.find((r) => r.role === 'assistant')?.model };
}

afterEach(() => {
  __shutdownAcpPool();
  __resetConnector();
});

test('the two ways an agent says its models', () => {
  assert.equal(modelInUse(modelsOf(option('carbon'))), 'Gemini Carbon');
  const older = modelsOf({ models: { currentModelId: 'b', availableModels: [{ modelId: 'a', name: 'A' }, { modelId: 'b', name: 'B' }] } });
  assert.equal(modelInUse(older), 'B');
  assert.equal(older?.configId, undefined);
  assert.equal(modelsOf({ sessionId: 'x' }), undefined);
  assert.equal(modelInUse(undefined), '');
});

test('a default whose description names the model is shown as that model', () => {
  const models = {
    configId: 'model',
    current: 'default',
    choices: [{ value: 'default', name: 'Default (recommended)', description: 'Sonnet 5.6 · Best for most tasks' }],
  };
  assert.equal(modelInUse(models), 'Sonnet 5.6');
});

test('without a choice the agent keeps its model, which is told and saved', async () => {
  const set = fakeAgent();
  assert.deepEqual(await turn(''), { told: ['Gemini Neon'], thoughts: [], wrote: 'Gemini Neon' });
  assert.deepEqual(set, []);
});

test('the model is chosen by id or by name', async () => {
  const set = fakeAgent();
  assert.equal((await turn('carbon')).wrote, 'Gemini Carbon');
  assert.equal((await turn('gemini carbon')).wrote, 'Gemini Carbon');
  assert.deepEqual(set, ['carbon', 'carbon']);
});

test('in an open chat a new choice counts from the next message, and none gives back the first', async () => {
  const set = fakeAgent();
  assert.equal((await turn('', 'chat')).wrote, 'Gemini Neon');
  assert.equal((await turn('carbon', 'chat')).wrote, 'Gemini Carbon');
  assert.equal((await turn('carbon', 'chat')).wrote, 'Gemini Carbon');
  assert.equal((await turn('', 'chat')).wrote, 'Gemini Neon');
  assert.deepEqual(set, ['carbon', 'neon']);
});

test('a model the agent does not have is left out, and the chat says so', async () => {
  const set = fakeAgent();
  const { wrote, thoughts } = await turn('gpt-9');
  assert.equal(wrote, 'Gemini Neon');
  assert.match(thoughts.join(), /"gpt-9" is not among/);
  assert.deepEqual(set, []);
});

test('an agent that says nothing of its models still answers', async () => {
  fakeAgent({ says: false });
  assert.deepEqual(await turn(''), { told: [], thoughts: [], wrote: undefined });
});

test('a change made by the agent in the middle of a turn is followed', async () => {
  fakeAgent({
    during: (ctx) =>
      ctx.client.notify('session/update', {
        sessionId: 's1',
        update: { sessionUpdate: 'config_option_update', ...option('carbon') },
      }),
  });
  const { told, wrote } = await turn('');
  assert.deepEqual(told, ['Gemini Neon', 'Gemini Carbon']);
  assert.equal(wrote, 'Gemini Carbon');
});

test('the list of an agent', async () => {
  fakeAgent();
  assert.deepEqual(await fetchProviderModels(provider), {
    ok: true,
    ids: ['neon', 'carbon'],
    names: { neon: 'Gemini Neon', carbon: 'Gemini Carbon' },
    current: 'Gemini Neon',
  });
});

test('no list from an agent without a login, or without models', async () => {
  fakeAgent({ auth: true });
  const locked = await fetchProviderModels(provider);
  assert.match(locked.ok ? '' : locked.error, /requires authentication/);
  fakeAgent({ says: false });
  const silent = await fetchProviderModels(provider);
  assert.match(silent.ok ? '' : silent.error, /does not say which models/);
});
