import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-answers-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { agent as acpAgent, PROTOCOL_VERSION } from '@agentclientprotocol/sdk/unstable';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { __resetConnector, __setConnector, __shutdownAcpPool } from '../../harness/acp_pool.js';
import { listForAgent, readSession } from '../../session/index.js';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { registerTaskBridge, setTaskBridgeUrl } from './mcp_bridge.js';
import { WebSessionController } from './server.js';
import { noteAnswer, servedAnswers } from './served_answers.js';

after(() => {
  __shutdownAcpPool();
  __resetConnector();
  rmSync(home, { recursive: true, force: true });
});

test('an answer is taken once, by the call with that name and those arguments', () => {
  noteAnswer('s', 'a', {}, 'nobody listens yet');
  const answers = servedAnswers('s');
  noteAnswer('s', 'a', { x: 1, y: 2 }, 'first');
  noteAnswer('s', 'a', { x: 2 }, 'second');
  noteAnswer('other', 'a', { x: 3 }, 'of another conversation');
  assert.equal(answers.take('a', { x: 3 }), undefined);
  assert.equal(answers.take('b', { x: 2 }), undefined);
  assert.equal(answers.take('a', { x: 2 }), 'second');
  assert.equal(answers.take('a', { y: 2, x: 1 }), 'first');
  assert.equal(answers.take('a', { x: 2 }), undefined);

  // The end of a run does not close the one that came after it.
  const next = servedAnswers('s');
  answers.close();
  noteAnswer('s', 'a', {}, 'third');
  assert.equal(next.take('a', {}), 'third');
  next.close();
});

// As Antigravity 1.3.0 reports a call (seen in a saved conversation): the tool in
// the title, and for result a summary of its own instead of the answer.
test("the saved result is caretaker's answer, not the agent's summary of the call", async () => {
  const dir = join(home, 'work');
  mkdirSync(dir);
  const provider = { name: 'p', type: 'acp', endpoint: '', command: 'fake' } as ProviderConfig;
  const agent = { id: 'a', name: 'Ada', systemPrompt: '', provider: 'p', model: '', maxTurns: 5, allowedTools: ['mcp__canvas__*'] } as AgentConfig;
  writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [provider], projects: [{ id: 'web', name: 'Web', workingDir: dir, agentId: 'a', active: true }] }));
  writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));

  const app = new Hono();
  registerTaskBridge(app);
  const server = serve({ fetch: app.fetch, port: 0 });
  setTaskBridgeUrl(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/mcp/task`);

  let servers: any[] = [];
  const use = async (ctx: any, id: string, name: string, tool: string, args: Record<string, unknown>, summary: string) => {
    const send = (update: object) => ctx.client.notify('session/update', { sessionId: 'acp-1', update: { toolCallId: id, ...update } });
    await send({ sessionUpdate: 'tool_call', title: `${name}_${tool}`, kind: 'other', rawInput: { arguments: args, ...args } });
    const { url, headers } = servers.find((s) => s.name === name);
    const mcp = new Client({ name: 'fake', version: '0' });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: Object.fromEntries(headers.map((h: any) => [h.name, h.value])) } }));
    await mcp.callTool({ name: tool, arguments: args });
    await mcp.close();
    await send({ sessionUpdate: 'tool_call_update', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: summary } }] });
  };
  const fake = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: { mcpCapabilities: { http: true } } }))
    .onRequest('session/new', (ctx: any) => {
      servers = ctx.params.mcpServers;
      return { sessionId: 'acp-1' };
    })
    .onRequest('session/prompt', async (ctx: any) => {
      await use(ctx, 't1', 'caretaker-coordinator', 'task_start', { title: 'Merge card', objective: 'Try it', start: false }, 'Start test task for merge card');
      await use(ctx, 't2', 'caretaker-canvas', 'canvas_create', { name: 'Notes', format: 'markdown', content: '# Hi' }, 'Create notes canvas');
      const send = (update: object) => ctx.client.notify('session/update', { sessionId: 'acp-1', update: { toolCallId: 't3', ...update } });
      await send({ sessionUpdate: 'tool_call', title: 'Running view_file', kind: 'read', rawInput: { AbsolutePath: '/x' } });
      await send({ sessionUpdate: 'tool_call_update', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'its own tool' } }] });
      return { stopReason: 'end_turn' };
    });
  __setConnector((_p, client) => {
    const conn = client.connect(fake);
    return { conn, kill: () => conn.close() };
  });

  const shown = new Map<string, string>();
  const errors: string[] = [];
  const silent = {
    onChunk() {}, onThinking() {}, onToolCall() {}, onDone() {},
    onToolResult: (id: string, text: string) => void shown.set(id, text),
    onError: (m: string) => void errors.push(m),
    askConfirm: async () => 'reject' as const,
  };
  try {
    await new WebSessionController({ agent, provider, tools: [], workingDir: dir }).start('go', silent as never, undefined, false, {}, undefined, undefined, true);
  } finally {
    setTaskBridgeUrl('');
    server.close();
  }
  assert.deepEqual(errors, []);
  // What the cards read (`task_card.ts`, `canvas_state.ts`).
  assert.match(shown.get('t1')!, /Task web-1: "Merge card"\./);
  assert.match(shown.get('t2')!, /Canvas c-[0-9a-f]{12}: "Notes"\./);
  assert.equal(shown.get('t3'), 'its own tool');
  const [{ meta }] = (await listForAgent('a')) as [any];
  const saved = (await readSession('a', meta.id)).messages.filter((m) => m.role === 'tool');
  assert.deepEqual(saved.map((m) => m.content), [...shown.values()]);
});
