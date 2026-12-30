import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CARETAKER_HOME = mkdtempSync(join(tmpdir(), 'ct-acpjudge-'));

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { agent as acpAgent, PROTOCOL_VERSION } from '@agentclientprotocol/sdk/unstable';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { __resetConnector, __setConnector } from '../acp_pool.js';
import { supervise } from './supervisor.js';

afterEach(() => __resetConnector());

const provider: ProviderConfig = { name: 'c', type: 'acp', endpoint: '', command: 'fake' };
const judge: AgentConfig = { id: 'j', name: 'J', systemPrompt: 'MINE', provider: 'c', model: 'Haiku', allowedTools: [], maxTurns: 5 };

/** One verdict asked to a fake ACP agent that sends `updates` and ends its turn. */
async function ask(agentName: string, updates: object[], signal?: AbortSignal) {
  const seen: { session?: any; prompt?: any; model?: any } = {};
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}, agentInfo: { name: agentName, version: '1' } }))
    .onRequest('session/new', (ctx: any) => {
      seen.session = ctx.params;
      const options = ['default', 'haiku'].map((value) => ({ value, name: value }));
      return { sessionId: 's', configOptions: [{ type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: 'default', options }] };
    })
    .onRequest('session/set_config_option', (ctx: any) => {
      seen.model = ctx.params.value;
      return { configOptions: [] };
    })
    .onRequest('session/prompt', async (ctx: any) => {
      seen.prompt = ctx.params.prompt.map((b: any) => b.text).join('\n');
      for (const update of updates) await ctx.client.notify('session/update', { sessionId: 's', update });
      if (signal) await new Promise(() => {});
      return { stopReason: 'end_turn' };
    });
  __setConnector((_p, client) => {
    const conn = client.connect(app);
    return { conn, kill: () => conn.close() };
  });
  const verdict = await supervise({
    agent: judge,
    provider,
    transcript: [{ user: 'go' }],
    call: { name: 'bash', args: { command: 'ls' } },
    workingDir: '/project',
    signal,
  });
  return { verdict, seen };
}
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const ALLOW = says('{"decision":"allow","reason":"ok"}');

test('Claude judges as a plain model: its own prompt and tools are taken away', async () => {
  const { verdict, seen } = await ask('@agentclientprotocol/claude-agent-acp', [ALLOW]);
  assert.deepEqual(verdict, { decision: 'allow', reason: 'ok' });
  assert.equal(seen.model, 'haiku');
  assert.deepEqual(seen.session._meta.claudeCode.options.tools, []);
  assert.match(seen.session._meta.systemPrompt, /^MINE\n\nYou are the supervisor/);
  assert.doesNotMatch(seen.prompt, /You are the supervisor/);
  assert.notEqual(seen.session.cwd, '/project');
});

test('any other agent gets the instructions with the question', async () => {
  const { verdict, seen } = await ask('codex-acp', [ALLOW]);
  assert.equal(verdict.decision, 'allow');
  assert.equal(seen.session._meta, undefined);
  assert.match(seen.prompt, /You are the supervisor[\s\S]*use no tool[\s\S]*pending_call/);
});

test('a judge that reaches for a tool gives no verdict, whatever it says next', async () => {
  const { verdict } = await ask('codex-acp', [{ sessionUpdate: 'tool_call', toolCallId: 't', title: 'read', status: 'pending' }, ALLOW]);
  assert.deepEqual([verdict.decision, verdict.failed], ['ask', 'tool']);
});

test('a stop ends an agent that does not answer', async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 200);
  const { verdict } = await ask('codex-acp', [], stop.signal);
  assert.equal(verdict.decision, 'ask');
});
