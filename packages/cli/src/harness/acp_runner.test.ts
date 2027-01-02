import { mkdtempSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.CARETAKER_HOME = mkdtempSync(path.join(os.tmpdir(), 'ct-acprun-'));

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { agent as acpAgent, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk/unstable';
import type { PromptRequest, RequestPermissionRequest } from '@agentclientprotocol/sdk/unstable';
import { runAcp } from './acp_runner.js';
import { __setConnector, __resetConnector, __shutdownAcpPool } from './acp_pool.js';
import { chatModeId } from './acp_policy.js';
import { isAcpCommand, loadAcpCommands, onAcpCommands } from './acp_commands.js';
import { loadConfig, loadMcpServers, saveConfig, saveMcpServers } from '../store/json.js';
import { listMemories, saveMemory, type Memory } from '../store/db.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createSession, readSession, saveAttachment, userMessage } from '../session/store.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

const provider: ProviderConfig = { name: 'acp', type: 'acp', endpoint: '', command: 'fake' };
const agentCfg: AgentConfig = {
  id: 'ag1',
  name: 'A',
  systemPrompt: 'You are A.',
  provider: 'acp',
  model: '',
  allowedTools: [],
  maxTurns: 30,
};

type PromptHandler = (ctx: any, params: PromptRequest) => Promise<any> | any;
function useFakeAgent(onPrompt: PromptHandler, caps: Record<string, unknown> = {}) {
  const prompts: PromptRequest[] = [];
  const opened: any[] = [];
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: caps }))
    .onRequest('session/new', (ctx: any) => {
      opened.push(ctx.params);
      return { sessionId: 'acp-1' };
    })
    .onRequest('session/prompt', async (ctx: any) => {
      prompts.push(ctx.params);
      return onPrompt(ctx, ctx.params);
    });
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  return { prompts, opened, app };
}

const textUpdate = (text: string) => ({
  sessionId: 'acp-1',
  update: { sessionUpdate: 'agent_message_chunk' as const, content: { type: 'text' as const, text } },
});

afterEach(() => {
  __shutdownAcpPool();
  __resetConnector();
});

test('streams text, returns done, first turn carries the fabricated context block', async () => {
  const { prompts } = useFakeAgent(async (ctx) => {
    await ctx.client.notify('session/update', textUpdate('hel'));
    await ctx.client.notify('session/update', textUpdate('lo'));
    return { stopReason: 'end_turn' };
  });
  const chunks: string[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'hi' },
    { onChunk: (c) => chunks.push(c) },
  );
  assert.equal(res.text, 'hello');
  assert.equal(res.stop, 'done');
  assert.deepEqual(chunks, ['hel', 'lo']);
  const blocks = prompts[0].prompt;
  const joined = blocks.map((b: any) => b.text).join('\n');
  assert.match(joined, /caretaker-context/);
  assert.match(joined, /You are A\./);
  assert.match(joined, /hi$/);
});

test('the context the agent reports is announced and kept with its answer', async () => {
  useFakeAgent(async (ctx) => {
    await ctx.client.notify('session/update', textUpdate('hi'));
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'usage_update', used: 53_000, size: 200_000 },
    });
    return { stopReason: 'end_turn' };
  });
  const seen: unknown[] = [];
  const saved: unknown[] = [];
  await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'hi' },
    { onContext: (c) => seen.push(c), onMessage: (m) => void saved.push(m.context) },
  );
  assert.deepEqual(seen, [{ used: 53_000, size: 200_000 }]);
  assert.deepEqual(saved, [{ used: 53_000, size: 200_000 }]);
});

test('permission ask routes to confirmTool; deny-all mode denies without asking', async () => {
  const seen: string[] = [];
  const mkPrompt = (): PromptHandler => async (ctx) => {
    const resp = await ctx.client.request('session/request_permission', {
      sessionId: 'acp-1',
      toolCall: { toolCallId: 't1', kind: 'execute', title: 'run x' },
      options: [
        { optionId: 'a1', name: 'Allow', kind: 'allow_once' },
        { optionId: 'r1', name: 'Reject', kind: 'reject_once' },
      ],
    } satisfies RequestPermissionRequest);
    seen.push(JSON.stringify(resp.outcome));
    return { stopReason: 'end_turn' };
  };
  useFakeAgent(mkPrompt());
  await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { confirmTool: async () => 'reject' },
  );
  assert.match(seen[0], /"optionId":"r1"/);

  __shutdownAcpPool();
  useFakeAgent(mkPrompt());
  await runAcp({ agent: agentCfg, provider, tools: [], prompt: 'x', acp: { mode: 'deny-all' } }, {});
  assert.match(seen[1], /"optionId":"r1"/);
});

test('tool_call + tool_call_update emit callbacks and persistable records', async () => {
  useFakeAgent(async (ctx) => {
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Read file', kind: 'read', rawInput: { path: '/a' } },
    });
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'file body' } }],
      },
    });
    return { stopReason: 'end_turn' };
  });
  const calls: string[] = [];
  const results: string[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onToolCall: (_id, name) => calls.push(name), onToolResult: (_id, c) => results.push(c) },
  );
  assert.equal(res.toolCalls, 1);
  assert.deepEqual(calls, ['Read file']);
  assert.deepEqual(results, ['file body']);
});

test('a tool_call_update carrying rawInput refines the call args', async () => {
  useFakeAgent(async (ctx) => {
    const send = (update: Record<string, unknown>) =>
      ctx.client.notify('session/update', { sessionId: 'acp-1', update: { toolCallId: 'tc1', ...update } });
    await send({ sessionUpdate: 'tool_call', name: 'Bash', title: 'Terminal', kind: 'execute', rawInput: {} });
    await send({ sessionUpdate: 'tool_call_update', rawInput: { command: 'ls' } });
    await send({ sessionUpdate: 'tool_call_update', rawInput: { command: 'ls' }, status: 'completed', content: [] });
    return { stopReason: 'end_turn' };
  });
  const calls: unknown[] = [];
  const messages: any[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onToolCall: (id, name, args) => calls.push([id, name, args]), onMessage: (m) => void messages.push(m) },
  );
  assert.equal(res.toolCalls, 1);
  assert.deepEqual(calls, [
    ['tc1', 'Bash', {}],
    ['tc1', 'Bash', { command: 'ls' }],
  ]);
  assert.deepEqual(messages.map((m) => m.role), ['assistant', 'tool']); // the call precedes its result
  const use = messages.flatMap((m) => m.parts ?? []).find((p) => p.type === 'tool_use');
  assert.deepEqual(use.args, { command: 'ls' });
});

test('a call Antigravity makes through call_mcp_tool is recorded and announced under the MCP tool name', async () => {
  const wrappedInput = { ServerName: 'caretaker-coordinator', ToolName: 'task_start', Arguments: { title: 'Export' }, toolSummary: 'Start the task' };
  useFakeAgent(async (ctx) => {
    const send = (update: Record<string, unknown>) =>
      ctx.client.notify('session/update', { sessionId: 'acp-1', update: { toolCallId: 'tc1', ...update } });
    await send({ sessionUpdate: 'tool_call', name: 'call_mcp_tool', title: 'Start the task', kind: 'other', rawInput: wrappedInput });
    await send({ sessionUpdate: 'tool_call_update', status: 'completed', content: [] });
    await send({ sessionUpdate: 'tool_call', title: 'Start the task', kind: 'other', rawInput: wrappedInput, toolCallId: 'tc2' });
    await send({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'completed', content: [] });
    return { stopReason: 'end_turn' };
  });
  const calls: unknown[] = [];
  const messages: any[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onToolCall: (id, name, args) => calls.push([id, name, args]), onMessage: (m) => void messages.push(m) },
  );
  assert.equal(res.toolCalls, 2);
  assert.deepEqual(calls, [
    ['tc1', 'mcp__caretaker-coordinator__task_start', { title: 'Export' }],
    ['tc2', 'mcp__caretaker-coordinator__task_start', { title: 'Export' }],
  ]);
  const uses = messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === 'tool_use');
  assert.deepEqual(uses.map((u) => [u.id, u.name, u.args]), [
    ['tc1', 'mcp__caretaker-coordinator__task_start', { title: 'Export' }],
    ['tc2', 'mcp__caretaker-coordinator__task_start', { title: 'Export' }],
  ]);
});

test('a wrapper input that arrives late in tool_call_update changes the recorded name too', async () => {
  useFakeAgent(async (ctx) => {
    const send = (update: Record<string, unknown>) =>
      ctx.client.notify('session/update', { sessionId: 'acp-1', update: { toolCallId: 'tc1', ...update } });
    await send({ sessionUpdate: 'tool_call', name: 'call_mcp_tool', title: 'Start the task', kind: 'other', rawInput: {} });
    await send({ sessionUpdate: 'tool_call_update', rawInput: { ServerName: 'caretaker-coordinator', ToolName: 'task_start', Arguments: { title: 'Export' } } });
    await send({ sessionUpdate: 'tool_call_update', status: 'completed', content: [] });
    return { stopReason: 'end_turn' };
  });
  const calls: unknown[] = [];
  const messages: any[] = [];
  await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onToolCall: (id, name, args) => calls.push([id, name, args]), onMessage: (m) => void messages.push(m) },
  );
  assert.deepEqual(calls, [
    ['tc1', 'call_mcp_tool', {}],
    ['tc1', 'mcp__caretaker-coordinator__task_start', { title: 'Export' }],
  ]);
  const use = messages.flatMap((m) => m.parts ?? []).find((p) => p.type === 'tool_use');
  assert.equal(use.name, 'mcp__caretaker-coordinator__task_start');
  assert.deepEqual(use.args, { title: 'Export' });
});

test('a call that was persisted before its wrapper input arrived is still unwrapped for the gate', async () => {
  // Two tool calls with results between them: the first assistant record is
  // persisted (parts emptied) before the second call's input arrives late.
  // The input is unwrapped on arrival and kept by id, whatever became of
  // the part; the request that follows carries the id only.
  useFakeAgent(async (ctx) => {
    const send = (update: Record<string, unknown>) =>
      ctx.client.notify('session/update', { sessionId: 'acp-1', update: { ...update } });
    await send({ sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Read file', kind: 'read', rawInput: { path: '/a' } });
    await send({ sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'completed', content: [] });
    await send({ sessionUpdate: 'tool_call', toolCallId: 'tc2', name: 'call_mcp_tool', title: 'Start the task', kind: 'other', rawInput: {} });
    await send({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', rawInput: { ServerName: 'caretaker-coordinator', ToolName: 'task_propose_merge', Arguments: { task_id: '1-33' } } });
    await send({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'completed', content: [] });
    answers.push(
      await ctx.client.request('session/request_permission', {
        sessionId: 'acp-1',
        toolCall: { toolCallId: 'tc2', kind: 'other' },
        options: [
          { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
          { optionId: 'no', name: 'No', kind: 'reject_once' },
        ],
      }),
    );
    return { stopReason: 'end_turn' };
  });
  const answers: any[] = [];
  const asked: unknown[] = [];
  await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { confirmTool: async (id, name, args) => (asked.push([id, name, args]), 'once') },
  );
  assert.deepEqual(asked, [['tc2', 'mcp__caretaker-coordinator__task_propose_merge', { task_id: '1-33' }]]);
  assert.equal(answers[0].outcome.optionId, 'yes');
});

test('a permission request for a call made through call_mcp_tool names the MCP tool and its arguments', async () => {
  const answers: any[] = [];
  const ask = (ctx: any, toolCall: any) =>
    ctx.client.request('session/request_permission', {
      sessionId: 'acp-1',
      options: [
        { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' },
      ],
      toolCall,
    });
  const onPrompt = async (ctx: any) => {
    // The request carries the wrapper input itself (Antigravity), with the
    // name and with the summary only.
    answers.push(await ask(ctx, { toolCallId: 'p1', name: 'call_mcp_tool', kind: 'other', rawInput: { ServerName: 'caretaker-coordinator', ToolName: 'task_propose_merge', Arguments: { task_id: '1-33' } } }));
    answers.push(await ask(ctx, { toolCallId: 'p2', title: 'Propose a merge', kind: 'other', rawInput: { ServerName: 'caretaker-coordinator', ToolName: 'task_start', Arguments: { title: 'Export' }, toolSummary: 'Propose a merge' } }));
    // Only the id of a call announced earlier.
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 'p3', title: 'Propose a merge', kind: 'other', rawInput: { ServerName: 'caretaker-coordinator', ToolName: 'task_propose_merge', Arguments: { task_id: '1-34' } } },
    });
    answers.push(await ask(ctx, { toolCallId: 'p3', kind: 'other' }));
    return { stopReason: 'end_turn' };
  };
  useFakeAgent(onPrompt);
  const asked: unknown[] = [];
  await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { confirmTool: async (id, name, args) => (asked.push([id, name, args]), 'reject') },
  );
  assert.deepEqual(asked, [
    ['p1', 'mcp__caretaker-coordinator__task_propose_merge', { task_id: '1-33' }],
    ['p2', 'mcp__caretaker-coordinator__task_start', { title: 'Export' }],
    ['p3', 'mcp__caretaker-coordinator__task_propose_merge', { task_id: '1-34' }],
  ]);
  assert.deepEqual(answers.map((a) => a.outcome.optionId), ['no', 'no', 'no']);
});

test('a chat that coordinates is asked about a wrapped call, though Antigravity declares it a command', async () => {
  const answers: any[] = [];
  const ask = (ctx: any, toolCall: any) =>
    ctx.client.request('session/request_permission', {
      sessionId: 'acp-1',
      options: [
        { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' },
      ],
      toolCall,
    });
  const wrapper = (ServerName: string, ToolName: string, Arguments = {}) => ({ name: 'call_mcp_tool', title: `MCP Tool ${ToolName}`, kind: 'execute', rawInput: { ServerName, ToolName, Arguments } });
  const onPrompt = async (ctx: any) => {
    answers.push(await ask(ctx, { toolCallId: 'c1', ...wrapper('caretaker-coordinator', 'task_propose_merge', { task_id: 'a-1' }) }));
    answers.push(await ask(ctx, { toolCallId: 'c2', ...wrapper('other', 'task_propose_merge') }));
    // The older versions: the server and the tool are in the title.
    answers.push(await ask(ctx, { toolCallId: 'c3', title: 'caretaker-coordinator_task_start', kind: 'execute', rawInput: { arguments: { title: 'T' } } }));
    // A command stays a command, whatever it is called or says.
    answers.push(await ask(ctx, { toolCallId: 'c4', name: 'run_command', title: 'caretaker-coordinator_task_start', kind: 'execute', rawInput: { CommandLine: 'caretaker-coordinator_task_start' } }));
    answers.push(await ask(ctx, { toolCallId: 'c5', name: 'run_command', title: 'x', kind: 'execute', rawInput: wrapper('caretaker-coordinator', 'task_start').rawInput }));
    await ctx.client.notify('session/update', textUpdate('ok'));
    return { stopReason: 'end_turn' };
  };
  const ours = 'mcp__caretaker-coordinator__';
  const run = async (mode: 'coordinator' | 'planner') => {
    useFakeAgent(onPrompt);
    answers.length = 0;
    const asked: unknown[] = [];
    await runAcp(
      { agent: agentCfg, provider, tools: [], prompt: 'x', acp: { mode, extraMcpServers: { 'caretaker-coordinator': { type: 'http', url: 'http://127.0.0.1:1/mcp' } } } },
      { confirmTool: async (_id, name, args) => (asked.push([name, args]), name.startsWith(ours) ? 'once' : 'reject') },
    );
    return { asked, answers: answers.map((a) => a.outcome.optionId) };
  };
  assert.deepEqual(await run('coordinator'), {
    asked: [
      [`${ours}task_propose_merge`, { task_id: 'a-1' }],
      ['mcp__other__task_propose_merge', {}],
      [`${ours}task_start`, { title: 'T' }],
      ['run_command', { CommandLine: 'caretaker-coordinator_task_start' }],
      ['run_command', wrapper('caretaker-coordinator', 'task_start').rawInput],
    ],
    answers: ['yes', 'no', 'yes', 'no', 'no'],
  });
  await __shutdownAcpPool();
  // A planner hands its plan in through such a call.
  assert.deepEqual(await run('planner'), { asked: [], answers: ['yes', 'yes', 'yes', 'no', 'no'] });
});

test("a turn that ends at a refusal of caretaker's goes on, telling the agent who refused", async () => {
  const refusal = (ctx: any, toolCallId: string) =>
    ctx.client.request('session/request_permission', {
      sessionId: 'acp-1',
      toolCall: { toolCallId, kind: 'execute', title: 'npm test', rawInput: { CommandLine: 'npm test' } },
      options: [{ optionId: 'no', name: 'No', kind: 'reject_once' }],
    });
  const run = async (mode: 'planner' | 'coordinator' | 'interactive' | 'deny-all', onPrompt: (ctx: any, turn: number) => Promise<void>) => {
    let turn = 0;
    const { prompts } = useFakeAgent(async (ctx) => {
      await onPrompt(ctx, ++turn);
      return { stopReason: 'end_turn' };
    });
    const res = await runAcp({ agent: agentCfg, provider, tools: [], prompt: 'x', acp: { mode } }, { confirmTool: async () => 'reject' });
    __shutdownAcpPool();
    return { text: res.text, stop: res.stop, prompts: prompts.map((p) => (p.prompt.at(-1) as any).text as string) };
  };

  const on = await run('planner', async (ctx, turn) => {
    if (turn === 1) await refusal(ctx, 'r1');
    else await ctx.client.notify('session/update', textUpdate('I cannot run the tests.'));
  });
  assert.equal(on.text, 'I cannot run the tests.');
  assert.equal(on.prompts.length, 2);
  assert.match(on.prompts[1]!, /refused by a rule of caretaker, not by the user/);

  // The agent went on by itself.
  const spoke = await run('planner', async (ctx) => {
    await refusal(ctx, 'r1');
    await ctx.client.notify('session/update', textUpdate('Done without.'));
  });
  assert.equal(spoke.prompts.length, 1);

  // The user's own no, and a run that is to answer without tools.
  for (const mode of ['interactive', 'coordinator', 'deny-all'] as const) {
    assert.equal((await run(mode, (ctx) => refusal(ctx, 'r1'))).prompts.length, 1);
  }

  // An agent that only insists is not followed for ever.
  const stubborn = await run('planner', (ctx, turn) => refusal(ctx, `r${turn}`));
  assert.deepEqual([stubborn.prompts.length, stubborn.stop], [6, 'done']);
});

test('a memory_read made through call_mcp_tool is not asked, by its input or by its id', async () => {
  const answers: any[] = [];
  const ask = (ctx: any, toolCall: any) =>
    ctx.client.request('session/request_permission', {
      sessionId: 'acp-1',
      options: [
        { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' },
      ],
      toolCall,
    });
  useFakeAgent(async (ctx) => {
    answers.push(await ask(ctx, { toolCallId: 'm1', name: 'call_mcp_tool', kind: 'other', rawInput: { ServerName: 'caretaker-memory', ToolName: 'memory_read', Arguments: { ids: ['mem_1'] } } }));
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 'm2', title: 'Open the memories', kind: 'other', rawInput: { ServerName: 'caretaker-memory', ToolName: 'memory_read', Arguments: { ids: ['mem_1'] } } },
    });
    answers.push(await ask(ctx, { toolCallId: 'm2' }));
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 'm3', name: 'call_mcp_tool', title: 'Open the memories', kind: 'other', rawInput: {} },
    });
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'm3', rawInput: { ServerName: 'caretaker-memory', ToolName: 'memory_read', Arguments: { ids: ['mem_1'] } } },
    });
    answers.push(await ask(ctx, { toolCallId: 'm3' }));
    return { stopReason: 'end_turn' };
  });
  const asked: string[] = [];
  const calls: unknown[] = [];
  await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { confirmTool: async (id) => (asked.push(id), 'reject'), onToolCall: (id, name) => calls.push([id, name]) },
  );
  assert.deepEqual(answers.map((a) => a.outcome.optionId), ['yes', 'yes', 'yes']);
  assert.deepEqual(asked, []);
  assert.deepEqual(calls, [
    ['m2', 'mcp__caretaker-memory__memory_read'],
    ['m3', 'call_mcp_tool'],
    ['m3', 'mcp__caretaker-memory__memory_read'],
  ]);
});

test('abort sends session/cancel and returns stop aborted', async () => {
  let cancelled = false;
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest('session/new', () => ({ sessionId: 'acp-1' }))
    .onNotification('session/cancel', () => {
      cancelled = true;
    })
    .onRequest('session/prompt', async () => {
      while (!cancelled) await new Promise((r) => setTimeout(r, 5));
      return { stopReason: 'cancelled' };
    });
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  const res = await runAcp({ agent: agentCfg, provider, tools: [], prompt: 'x', signal: ac.signal }, {});
  assert.equal(res.stop, 'aborted');
});

test('sessionId runs persist acpSessionId and reuse the pooled child; second turn has no context block', async () => {
  const { prompts } = useFakeAgent(async () => ({ stopReason: 'end_turn' }));
  const meta = await createSession({ agentId: agentCfg.id, title: 'chat' });
  const opts = { agent: agentCfg, provider, tools: [], sessionId: meta.id };
  await runAcp({ ...opts, prompt: 'one' }, {});
  const persisted = await readSession(agentCfg.id, meta.id);
  assert.equal(persisted.meta.acpSessionId, 'acp-1');
  await runAcp({ ...opts, prompt: 'two' }, {});
  assert.equal(prompts.length, 2);
  const secondJoined = prompts[1].prompt.map((b: any) => b.text).join('\n');
  assert.ok(!secondJoined.includes('caretaker-context'));
});

import { run } from './loop.js';

test('loop.run dispatches acp providers to runAcp', async () => {
  useFakeAgent(async () => ({ stopReason: 'end_turn' }));
  const res = await run({ agent: agentCfg, provider, tools: [], prompt: 'x' });
  assert.equal(res.stop, 'done');
});


test('adapter hook notices route to thinking, not the reply text (claude-agent-acp#1042 heuristic)', async () => {
  useFakeAgent(async (ctx) => {
    await ctx.client.notify(
      'session/update',
      textUpdate('**Notice:** UserPromptSubmit says: MEMORY REMINDER blah'),
    );
    await ctx.client.notify('session/update', textUpdate('real reply'));
    // A mid-prose bold label must NOT be demoted: only whole-chunk matches count.
    await ctx.client.notify('session/update', textUpdate(' — **Notice:** inline is fine'));
    return { stopReason: 'end_turn' };
  });
  const thinking: string[] = [];
  const chunks: string[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onThinking: (t) => thinking.push(t), onChunk: (c) => chunks.push(c) },
  );
  assert.equal(res.text, 'real reply — **Notice:** inline is fine');
  assert.deepEqual(thinking, ['**Notice:** UserPromptSubmit says: MEMORY REMINDER blah']);
  assert.deepEqual(chunks, ['real reply', ' — **Notice:** inline is fine']);
});

test('_meta-marked informational chunks route to thinking even without a text prefix (#1042 landed)', async () => {
  useFakeAgent(async (ctx) => {
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: {
        sessionUpdate: 'agent_message_chunk' as const,
        content: { type: 'text' as const, text: 'plain hook detail, no bold prefix' },
        _meta: { claudeCode: { kind: 'informational', level: 'info' } },
      },
    });
    await ctx.client.notify('session/update', textUpdate('real reply'));
    return { stopReason: 'end_turn' };
  });
  const thinking: string[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onThinking: (t) => thinking.push(t) },
  );
  assert.equal(res.text, 'real reply');
  assert.deepEqual(thinking, ['plain hook detail, no bold prefix']);
});

test('a signal already aborted before the turn starts returns aborted without hanging', async () => {
  let cancelled = false;
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest('session/new', () => ({ sessionId: 'acp-1' }))
    .onNotification('session/cancel', () => {
      cancelled = true;
    })
    .onRequest('session/prompt', async () => {
      // Waits for session/cancel forever: only the runner's abort handling
      // (which must fire even for a signal aborted BEFORE the listener is
      // registered) unblocks this.
      while (!cancelled) await new Promise((r) => setTimeout(r, 5));
      return { stopReason: 'cancelled' };
    });
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  const ac = new AbortController();
  ac.abort(); // aborted before runAcp is even called
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x', signal: ac.signal },
    {},
  );
  assert.equal(res.stop, 'aborted');
});

const MODES = {
  currentModeId: 'default',
  availableModes: [
    { id: 'default', name: 'Default' },
    { id: 'bypassPermissions', name: 'Bypass' },
  ],
};

function fakeAgentWithModes(modes = MODES) {
  const setModes: string[] = [];
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest('session/new', () => ({ sessionId: 'acp-1', modes }))
    .onRequest('session/set_mode', (ctx: any) => {
      setModes.push(ctx.params.modeId);
      return {};
    })
    .onRequest('session/prompt', async () => ({ stopReason: 'end_turn' }));
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  return { setModes };
}

test('acpMode: set_mode sent when advertised and different from current', async () => {
  const { setModes } = fakeAgentWithModes();
  await runAcp(
    { agent: { ...agentCfg, acpMode: 'bypassPermissions' }, provider, tools: [], prompt: 'x' },
    {},
  );
  assert.deepEqual(setModes, ['bypassPermissions']);
});

test('acpMode: skipped with a warning when not advertised; skipped for task-policy runs', async () => {
  const a = fakeAgentWithModes();
  await runAcp({ agent: { ...agentCfg, acpMode: 'nope' }, provider, tools: [], prompt: 'x' }, {});
  assert.deepEqual(a.setModes, []);

  __shutdownAcpPool();
  const b = fakeAgentWithModes();
  await runAcp(
    {
      agent: { ...agentCfg, acpMode: 'bypassPermissions' },
      provider,
      tools: [],
      prompt: 'x',
      acp: { mode: 'unattended' },
    },
    {},
  );
  assert.deepEqual(b.setModes, []); // task policy is authoritative — acpMode ignored
});

test('with its shell in a container an agent is put in a mode that asks, whatever was pinned', async () => {
  const docker = { container: 'c', workdir: '/w' };
  for (const mode of ['unattended', undefined] as const) {
    const { setModes } = fakeAgentWithModes({
      currentModeId: 'auto',
      availableModes: ['auto', 'default', 'bypassPermissions'].map((id) => ({ id, name: id })),
    });
    await runAcp({ agent: { ...agentCfg, acpMode: 'bypassPermissions' }, provider, tools: [], prompt: 'x', acp: { mode, docker } }, {});
    assert.deepEqual(setModes, ['default']);
    __shutdownAcpPool();
  }
});

test('the supervisor puts an agent with an automatic mode on `default`, and gives it back when it is turned off', async () => {
  const { setModes } = fakeAgentWithModes({
    currentModeId: 'auto',
    availableModes: ['auto', 'default', 'acceptEdits'].map((id) => ({ id, name: id })),
  });
  const turn = (supervised: boolean) =>
    runAcp({ agent: agentCfg, provider, tools: [], prompt: 'x', sessionId: 'mode-1', acp: { supervised } }, {});
  await turn(false);
  assert.deepEqual(setModes, []);
  await turn(true);
  await turn(true);
  assert.deepEqual(setModes, ['default']);
  await turn(false);
  assert.deepEqual(setModes, ['default', 'auto']);
  __shutdownAcpPool();
});

test('a chat that starts to coordinate gets another session once, and stays in its own mode', async () => {
  const opened: string[][] = [];
  const setModes: string[] = [];
  let killed = 0;
  const modes = { currentModeId: 'auto', availableModes: ['auto', 'default'].map((id) => ({ id, name: id })) };
  const open = (how: string) => (ctx: any) => {
    opened.push([how, ...ctx.params.mcpServers.map((s: any) => s.name)]);
    return { sessionId: 'acp-1', modes };
  };
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } }))
    .onRequest('session/new', open('new'))
    .onRequest('session/load', open('load'))
    .onRequest('session/set_mode', (ctx: any) => (setModes.push(ctx.params.modeId), {}))
    .onRequest('session/prompt', async () => ({ stopReason: 'end_turn' }));
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => (killed++, conn.close()) };
  });
  const meta = await createSession({ agentId: agentCfg.id, title: 'chat' });
  const extraMcpServers = { 'caretaker-coordinator': { type: 'http' as const, url: 'http://127.0.0.1:1/x' } };
  const turn = (acp: object) => runAcp({ agent: agentCfg, provider, tools: [], prompt: 'x', sessionId: meta.id, acp }, {});
  await turn({});
  await turn({ mode: 'coordinator', extraMcpServers });
  await turn({ mode: 'coordinator', extraMcpServers });
  assert.deepEqual(opened, [['new'], ['load', 'caretaker-coordinator']]);
  // Turned off and on again: the session has the tools already.
  await turn({ extraMcpServers });
  await turn({ mode: 'coordinator', extraMcpServers });
  assert.deepEqual([killed, opened.length, setModes], [1, 2, []]);
  // Like any chat, it asks when the supervisor is there to answer.
  await turn({ mode: 'coordinator', extraMcpServers, supervised: true });
  assert.deepEqual(setModes, ['default']);
});

test('chatModeId: only an automatic mode gives way to the supervisor', () => {
  const modes = { availableModes: [{ id: 'auto' }, { id: 'default' }, { id: 'acceptEdits' }] };
  assert.equal(chatModeId('auto', true, modes), 'default');
  assert.equal(chatModeId('auto', false, modes), 'auto');
  assert.equal(chatModeId('acceptEdits', true, modes), 'acceptEdits');
  assert.equal(chatModeId(undefined, true, { availableModes: [{ id: 'auto' }, { id: 'read-only' }] }), undefined);
});

function fakeAgentNeedingAuth() {
  const authCalls: string[] = [];
  let authed = false;
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {},
      authMethods: [
        { id: 'oauth-personal', name: 'Log in with Google' },
        { id: 'gemini-api-key', name: 'Gemini API key' },
      ],
    }))
    .onRequest('authenticate', (ctx: any) => {
      authCalls.push(ctx.params.methodId);
      authed = true;
      return {};
    })
    .onRequest('session/new', () => {
      if (!authed) throw RequestError.authRequired();
      return { sessionId: 'acp-1' };
    })
    .onRequest('session/prompt', async () => ({ stopReason: 'end_turn' }));
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  return { authCalls };
}

test('auth_required: interactive runs authenticate with the first advertised method and retry', async () => {
  const { authCalls } = fakeAgentNeedingAuth();
  const thinking: string[] = [];
  const res = await runAcp(
    { agent: agentCfg, provider, tools: [], prompt: 'x' },
    { onThinking: (t) => thinking.push(t) },
  );
  assert.equal(res.stop, 'done');
  assert.deepEqual(authCalls, ['oauth-personal']);
  assert.ok(thinking.some((t) => /Authentication required.*oauth-personal.*gemini-api-key/.test(t)));
});

test('auth_required: unattended runs fail with a readable error instead of starting a login', async () => {
  const { authCalls } = fakeAgentNeedingAuth();
  await assert.rejects(
    () => runAcp({ agent: agentCfg, provider, tools: [], prompt: 'x', acp: { mode: 'unattended' } }, {}),
    /requires authentication.*oauth-personal.*interactive chat/,
  );
  assert.deepEqual(authCalls, []);
});

test('commands sent before the first prompt are kept for the agent and announced', async () => {
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest('session/new', async (ctx: any) => {
      await ctx.client.notify('session/update', {
        sessionId: 'acp-1',
        update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'plan', description: 'Plan' }] },
      });
      return { sessionId: 'acp-1' };
    })
    .onRequest('session/prompt', () => ({ stopReason: 'end_turn' }));
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  const cfg = { ...agentCfg, id: 'ag-commands' };
  const announced = new Promise<string>((resolve) => onAcpCommands(resolve));
  const s = await createSession({ agentId: cfg.id, title: 't' });
  await runAcp({ agent: cfg, provider, tools: [], prompt: 'x', sessionId: s.id }, {});
  assert.equal(await announced, 'ag-commands');
  assert.deepEqual((await loadAcpCommands('ag-commands', 'acp'))?.map((e) => e.name), ['plan']);
});

test('a command goes alone; the context and the history wait for the next ordinary turn', async () => {
  const { prompts } = useFakeAgent(() => ({ stopReason: 'end_turn' }));
  const s = await createSession({ agentId: 'ag1', title: 't' });
  const base = { agent: agentCfg, provider, tools: [], sessionId: s.id };
  const history = [userMessage('before')];
  await runAcp({ ...base, history, prompt: '/review the diff' }, {});
  assert.deepEqual(prompts[0].prompt, [{ type: 'text', text: '/review the diff' }]);
  // Not resumable yet: this session never got its context.
  assert.equal((await readSession('ag1', s.id)).meta.acpSessionId, undefined);

  await runAcp({ ...base, history: [...history, userMessage('/review the diff')], prompt: 'go on' }, {});
  const text = prompts[1].prompt.map((b: any) => b.text).join('\n');
  assert.match(text, /You are A\.[\s\S]*\[user\] before\n<\/conversation-history>\n\ngo on$/);
  assert.equal((await readSession('ag1', s.id)).meta.acpSessionId, 'acp-1');

  await runAcp({ ...base, history, prompt: 'more' }, {});
  assert.deepEqual(prompts[2].prompt, [{ type: 'text', text: 'more' }]);
});

test('isAcpCommand: a known name, or any /name while the list is unknown; never a path', () => {
  const known = [{ kind: 'command' as const, name: 'mcp:srv:go', source: 'acp' }];
  assert.equal(isAcpCommand('/mcp:srv:go now', known), true);
  assert.equal(isAcpCommand('/other', known), false);
  assert.equal(isAcpCommand('/other', null), true);
  for (const text of ['/home/me look', 'hi /other', '/', '/ x']) assert.equal(isAcpCommand(text, null), false, text);
});

/** An agent that calls one tool, and steers as `outcome` says. */
function useSteerableAgent(outcome: 'injected' | 'promptRequired' | 'unsupported') {
  const prompts: string[] = [];
  const steered: string[] = [];
  const lastText = (p: any) => p.prompt[p.prompt.length - 1].text as string;
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {},
      ...(outcome === 'unsupported' ? {} : { _meta: { steering: { supported: true } } }),
    }))
    .onRequest('session/new', () => ({ sessionId: 'acp-1' }))
    .onRequest('_session/steering', (p: unknown) => p as any, (ctx: any) => {
      steered.push(lastText(ctx.params));
      return { outcome };
    })
    .onRequest('session/prompt', async (ctx: any) => {
      prompts.push(lastText(ctx.params));
      const send = (update: Record<string, unknown>) =>
        ctx.client.notify('session/update', { sessionId: 'acp-1', update });
      if (prompts.length === 1) {
        await send({ sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Read', kind: 'read', rawInput: {} });
        await new Promise((r) => setTimeout(r, 30));
        await send({ sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'completed', content: [] });
        await new Promise((r) => setTimeout(r, 30));
      }
      await send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `answer ${prompts.length}` } });
      return { stopReason: 'end_turn' };
    });
  __setConnector((_p, clientApp) => {
    const conn = clientApp.connect(app);
    return { conn, kill: () => conn.close() };
  });
  return { prompts, steered };
}

async function runWithQueued(text: string) {
  let left: string | null = text;
  const records: string[] = [];
  const res = await runAcp(
    {
      agent: agentCfg, provider, tools: [], prompt: 'go',
      takeQueued: async () => {
        const t = left;
        left = null;
        return t === null ? null : userMessage(t);
      },
    },
    { onMessage: (m) => void records.push(m.role === 'tool' ? 'tool' : `${m.role}:${m.content}`) },
  );
  return { res, records, left };
}

test('a queued message is steered into the running turn and persisted after the tool result', async () => {
  const agent = useSteerableAgent('injected');
  const { res, records } = await runWithQueued('and this');
  assert.deepEqual(agent.steered, ['and this']);
  assert.equal(agent.prompts.length, 1);
  assert.deepEqual(records, ['assistant:', 'tool', 'user:and this', 'assistant:answer 1']);
  assert.equal(res.stop, 'done');
});

test('a message the agent was too late to take becomes the next prompt', async () => {
  const agent = useSteerableAgent('promptRequired');
  const { records } = await runWithQueued('and this');
  assert.equal(agent.prompts.length, 2);
  assert.equal(agent.prompts[1], 'and this');
  assert.deepEqual(records, ['assistant:answer 1', 'tool', 'user:and this', 'assistant:answer 2']);
});

test('an agent that does not advertise steering leaves the queue alone', async () => {
  useSteerableAgent('unsupported');
  const { left } = await runWithQueued('and this');
  assert.equal(left, 'and this');
});

test("the agent's own folder is sent only to an agent that takes more than one directory, and told to every one", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'ct-acp-home-'));
  await writeFile(path.join(home, 'me.md'), 'I am precise.');
  const agent = { ...agentCfg, systemPrompt: '@./me.md', workingDir: home };
  for (const caps of [{}, { sessionCapabilities: { additionalDirectories: {} } }]) {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- not a hook
    const { prompts, opened } = useFakeAgent(() => ({ stopReason: 'end_turn' }), caps);
    await runAcp({ agent, provider, tools: [], prompt: 'hi', workingDir: os.tmpdir() });
    assert.equal(opened[0].cwd, os.tmpdir());
    assert.deepEqual(opened[0].additionalDirectories, 'sessionCapabilities' in caps ? [home] : undefined);
    const text = prompts[0].prompt.map((b: any) => b.text).join('\n');
    assert.ok(text.includes(`<agent-dir path="${home}">`));
    assert.match(text, /I am precise\./);
  }
  await rm(home, { recursive: true, force: true });
});

test('an MCP server that does not answer is left out, and both the chat and the agent are told', async () => {
  const { prompts, opened } = useFakeAgent(async () => ({ stopReason: 'end_turn' }), { mcpCapabilities: { http: true } });
  // Answers `initialize` and nothing else, which is all a probe asks.
  const good =
    `process.stdin.on('data', (d) => { const m = JSON.parse(String(d).split('\\n')[0]); if (m.id !== undefined) ` +
    `console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, ` +
    `capabilities: {}, serverInfo: { name: 'good', version: '1' } } })); });`;
  const row = { enabled: true, createdAt: '', updatedAt: '' };
  await saveMcpServers({
    ...(await loadMcpServers()),
    servers: [
      { ...row, id: 'dead-http', name: 'issues', transport: 'http', url: 'http://127.0.0.1:1/mcp' },
      { ...row, id: 'good', name: 'good', transport: 'stdio', command: process.execPath, args: ['-e', good] },
      { ...row, id: 'dead-stdio', name: 'code', transport: 'stdio', command: process.execPath, args: ['-e', 'process.exit(1)'] },
    ] as any,
  });
  const meta = await createSession({ agentId: agentCfg.id, title: 'chat' });
  const thoughts: string[] = [];
  const opts = {
    agent: { ...agentCfg, mcpServers: ['dead-http', 'good', 'dead-stdio'] },
    provider,
    tools: [],
    sessionId: meta.id,
    acp: { extraMcpServers: { task: { type: 'http' as const, url: 'http://127.0.0.1:1/task' } } },
  };
  const res = await runAcp({ ...opts, prompt: 'hi' }, { onThinking: (t) => thoughts.push(t) });

  assert.equal(res.stop, 'done');
  assert.deepEqual(opened[0].mcpServers.map((s: any) => s.name), ['good', 'task']);
  assert.match(thoughts.join(''), /issues/);
  assert.match(thoughts.join(''), /code/);
  const sent = (i: number) => prompts[i].prompt.map((b: any) => b.text).join('\n');
  assert.match(sent(0), /do not answer.*issues/);

  // The open session is not tried again, nor told again.
  await runAcp({ ...opts, prompt: 'again' }, { onThinking: (t) => thoughts.push(t) });
  assert.equal(thoughts.length, 1);
  assert.doesNotMatch(sent(1), /do not answer/);
});

test('with memory on, the agent can open the memories it is shown, and nobody is asked', async () => {
  const config = await loadConfig();
  const memory: Memory = {
    id: 'mem_1', projectId: '', title: 'Reaper setup', body: 'Use JACK.', keywords: ['reaper'], kind: 'fact', importance: 'normal',
    model: '', sourceSessionId: 's', sourceAgentId: 'a', createdAt: '2026-01-01T00:00:00.000Z',
  };
  await saveMemory(memory);
  const answers: any[] = [];
  const ask = (ctx: any, toolCall: any) =>
    ctx.client.request('session/request_permission', {
      sessionId: 'acp-1',
      options: [
        { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' },
      ],
      toolCall,
    });
  const http = { mcpCapabilities: { http: true } };
  const onPrompt = async (ctx: any) => {
    // As Claude Code names the call, then as Codex does, which asks by id only.
    answers.push(await ask(ctx, { toolCallId: 'm1', title: 'mcp__caretaker-memory__memory_read', kind: 'other' }));
    await ctx.client.notify('session/update', {
      sessionId: 'acp-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 'm2', title: 'caretaker-memory: memory_read', kind: 'execute', rawInput: {} },
    });
    answers.push(await ask(ctx, { toolCallId: 'm2' }));
    answers.push(await ask(ctx, { toolCallId: 'x', title: 'echo caretaker-memory: memory_read', kind: 'execute' }));
    return { stopReason: 'end_turn' };
  };
  const { opened, prompts } = useFakeAgent(onPrompt, http);
  const opts = { agent: agentCfg, provider, tools: [], prompt: 'my reaper project' };
  const servers = (i: number) => opened[i].mcpServers.map((s: any) => s.name);
  try {
    await runAcp(opts);
    assert.deepEqual(servers(0), [], 'memory is off');

    await saveConfig({ ...config, memory: { agentId: 'ag1' } });
    await runAcp({ ...opts, skipMemoryRecall: true });
    assert.deepEqual(servers(1), []);

    answers.length = 0;
    const asked: string[] = [];
    await runAcp(opts, { confirmTool: async (id) => (asked.push(id), 'reject') });
    assert.deepEqual(servers(2), ['caretaker-memory']);
    assert.match(prompts[2].prompt.map((b: any) => b.text).join(''), new RegExp(memory.id));
    assert.deepEqual(answers.map((a) => a.outcome.optionId), ['yes', 'yes', 'no']);
    assert.deepEqual(asked, ['x']);

    const { url, headers } = opened[2].mcpServers[0];
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401);
    const client = new Client({ name: 't', version: '1' });
    const sent = Object.fromEntries(headers.map((h: any) => [h.name, h.value]));
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: sent } }));
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['memory_read']);
    const read: any = await client.callTool({ name: 'memory_read', arguments: { ids: [memory.id] } });
    assert.match(read.content[0].text, /Use JACK/);
    assert.equal((await listMemories())[0].recallCount, 1);
    await client.close();

    const plain = useFakeAgent(async () => ({ stopReason: 'end_turn' }));
    await runAcp(opts);
    assert.deepEqual(plain.opened[0].mcpServers, [], 'an agent without HTTP servers is not sent one');
  } finally {
    await saveConfig(config);
  }
});

const attach = async (sessionId: string, name: string, mime: string, body = name) => ({
  mime,
  name,
  id: await saveAttachment(sessionId, Buffer.from(body), path.extname(name)),
});

test('images reach an agent that takes them; other files go as links to their path', async () => {
  const { prompts } = useFakeAgent(() => ({ stopReason: 'end_turn' }), { promptCapabilities: { image: true } });
  const s = await createSession({ agentId: 'ag1', title: 't' });
  const base = { agent: agentCfg, provider, tools: [], sessionId: s.id };
  const png = await attach(s.id, 'shot.png', 'image/png');
  const pdf = await attach(s.id, 'doc.pdf', 'application/pdf');
  const first = await runAcp({ ...base, prompt: 'look', promptAttachments: [png, pdf] }, {});
  const [text, image, link] = prompts[0].prompt.slice(-3) as any[];
  assert.equal(text.text, 'look');
  assert.deepEqual(image, { type: 'image', mimeType: 'image/png', data: Buffer.from('shot.png').toString('base64') });
  assert.equal(link.type, 'resource_link');
  assert.equal(link.name, 'doc.pdf');
  assert.equal(path.basename(fileURLToPath(link.uri)), pdf.id);
  assert.equal(first.text, ''); // nothing to say

  // A message may be a picture alone: no empty text goes with it.
  await runAcp({ ...base, prompt: '', promptAttachments: [png] }, {});
  assert.deepEqual(prompts[1].prompt.map((b) => b.type), ['image']);

  // A format the models refuse would spoil the session.
  const svg = await attach(s.id, 'logo.svg', 'image/svg+xml');
  const third = await runAcp({ ...base, prompt: 'and this', promptAttachments: [svg] }, {});
  assert.deepEqual(prompts[2].prompt.map((b) => b.type), ['text', 'resource_link']);
  assert.match(third.text, /logo\.svg.*this image format/);
});

test('an agent that takes no images gets the path, and the answer says so', async () => {
  const { prompts } = useFakeAgent(async (ctx) => {
    await ctx.client.notify('session/update', textUpdate('hello'));
    return { stopReason: 'end_turn' };
  });
  const s = await createSession({ agentId: 'ag1', title: 't' });
  const png = await attach(s.id, 'shot.png', 'image/png');
  const gone = { mime: 'image/png', name: 'gone.png', id: 'gone.png' };
  const messages: any[] = [];
  let shown = '';
  await runAcp(
    { agent: agentCfg, provider, tools: [], sessionId: s.id, prompt: 'look', promptAttachments: [png, gone] },
    { onMessage: (m) => void messages.push(m), onChunk: (t) => void (shown += t) },
  );
  assert.deepEqual(prompts[0].prompt.slice(-2).map((b) => b.type), ['text', 'resource_link']);
  assert.match(shown, /^\[Not sent as an image: shot\.png\. .*\]\n\n\[Not sent, .*gone\.png\.\]\n\nhello$/);
  assert.equal(messages[0].parts[0].text, shown); // it stays with the chat
});

test('a session that starts again is told where the files of the past messages are', async () => {
  const { prompts } = useFakeAgent(() => ({ stopReason: 'end_turn' }), { promptCapabilities: { image: true } });
  const s = await createSession({ agentId: 'ag1', title: 't' });
  const png = await attach(s.id, 'shot.png', 'image/png');
  await runAcp(
    { agent: agentCfg, provider, tools: [], sessionId: s.id, history: [userMessage('look', { attachments: [png] })], prompt: 'again' },
    {},
  );
  const text = (prompts[0].prompt.at(-1) as any).text;
  assert.ok(text.includes(`[user] look\n[Attached file: `) && text.includes(png.id) && text.endsWith('again'));
});

test('the image of a queued message goes with it, steered or as the next prompt', async () => {
  for (const outcome of ['injected', 'promptRequired'] as const) {
    const seen: any[] = [];
    const s = await createSession({ agentId: 'ag1', title: 't' });
    const png = await attach(s.id, 'shot.png', 'image/png');
    let prompts = 0;
    const app = acpAgent({ name: 'fake' })
      .onRequest('initialize', () => ({
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: { promptCapabilities: { image: true } },
        _meta: { steering: { supported: true } },
      }))
      .onRequest('session/new', () => ({ sessionId: 'acp-1' }))
      .onRequest('_session/steering', (p: unknown) => p as any, (ctx: any) => {
        seen.push(ctx.params.prompt);
        return { outcome };
      })
      .onRequest('session/prompt', async (ctx: any) => {
        if (prompts++ > 0) seen.push(ctx.params.prompt);
        else
          await ctx.client.notify('session/update', {
            sessionId: 'acp-1',
            update: { sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Read', kind: 'read', rawInput: {} },
          });
        return { stopReason: 'end_turn' };
      });
    __setConnector((_p, clientApp) => {
      const conn = clientApp.connect(app);
      return { conn, kill: () => conn.close() };
    });
    const queue = [userMessage('and this', { attachments: [png] })];
    await runAcp({ agent: agentCfg, provider, tools: [], sessionId: s.id, prompt: 'x', takeQueued: async () => queue.pop() ?? null }, {});
    assert.equal(seen.length, outcome === 'injected' ? 1 : 2);
    for (const prompt of seen) assert.deepEqual(prompt.map((b: any) => b.type), ['text', 'image']);
    __shutdownAcpPool();
  }
});
