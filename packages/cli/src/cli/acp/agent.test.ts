import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  client,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientContext,
  type InitializeResponse,
  type RequestPermissionRequest,
  type SessionConfigOption,
  type SessionUpdate,
} from '@agentclientprotocol/sdk/unstable';
import { listForAgent, readSession } from '../../session/index.js';
import { loadAgents, saveAgents, saveConfig, loadConfig } from '../../store/json.js';
import type { AgentConfig } from '../../types.js';
import { createAcpAgent } from './agent.js';

// A provider that answers with whatever the test queued, one entry per request.
type Reply = { text?: string; tool?: { name: string; args: unknown }; hang?: true };
let replies: Reply[] = [];
let requests: any[] = [];
/** What the provider says of a model's reasoning, by model; as Ollama does. */
let thinking: Record<string, { values: unknown[]; default?: unknown; after?: number }> = {};
let server: Server;
let cwd = '';
const savedHome = process.env.CARETAKER_HOME;

before(async () => {
  server = createServer((req, res) => {
    // It does not say how large the window of its models is.
    if (req.method === 'GET') return void res.writeHead(404).end();
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.url === '/api/show') {
        const levels = thinking[JSON.parse(body).model];
        const answer = () =>
          levels
            ? res.end(JSON.stringify({ capabilities: ['thinking'], thinking: levels }))
            : res.writeHead(404).end();
        return void setTimeout(answer, levels?.after ?? 0);
      }
      requests.push(JSON.parse(body));
      const r = replies.shift() ?? { text: 'nothing queued' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const delta = r.tool
        ? {
            tool_calls: [
              {
                index: 0,
                id: `call_${requests.length}`,
                function: { name: r.tool.name, arguments: JSON.stringify(r.tool.args) },
              },
            ],
          }
        : { content: r.text ?? '' };
      res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      if (r.hang) return;
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: r.tool ? 'tool_calls' : 'stop' }] })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
});

after(() => {
  server.closeAllConnections();
  server.close();
  if (savedHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = savedHome;
});

const agentConfig = (id: string, extra: Partial<AgentConfig> = {}): AgentConfig => ({
  id,
  name: id.toUpperCase(),
  systemPrompt: `You are ${id}.`,
  provider: 'fake',
  model: 'm',
  allowedTools: ['read_file', 'write', 'bash'],
  confirmTools: ['write'],
  maxTurns: 5,
  ...extra,
});

beforeEach(async () => {
  process.env.CARETAKER_HOME = mkdtempSync(path.join(os.tmpdir(), 'ct-acp-agent-'));
  cwd = mkdtempSync(path.join(os.tmpdir(), 'ct-acp-project-'));
  replies = [];
  requests = [];
  thinking = {};
  const { port } = server.address() as AddressInfo;
  await saveConfig({
    ...(await loadConfig()),
    providers: [{ name: 'fake', endpoint: `http://127.0.0.1:${port}` }],
  });
  await saveAgents([agentConfig('one'), agentConfig('two', { workingDir: '/elsewhere' })]);
});

/** An editor: records the updates and answers permission requests with `answer`. */
function editor(answer = 'once') {
  const updates: SessionUpdate[] = [];
  const asked: RequestPermissionRequest[] = [];
  const app = client({ name: 'editor' })
    .onNotification('session/update', ({ params }) => void updates.push(params.update))
    .onRequest('session/request_permission', ({ params }) => {
      asked.push(params);
      return { outcome: { outcome: 'selected', optionId: answer } };
    });
  const said = () =>
    updates
      .map((u) =>
        u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text'
          ? u.content.text
          : '',
      )
      .join('');
  return { app, updates, asked, said };
}

type Editor = ReturnType<typeof editor>;
const withAgent = <T>(
  e: Editor,
  op: (agent: ClientContext) => Promise<T>,
  defaultAgent?: string,
): Promise<T> =>
  e.app.connectWith(createAcpAgent(defaultAgent), async (agent) => {
    await agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
    });
    return op(agent);
  });
const open = (agent: ClientContext) => agent.request('session/new', { cwd, mcpServers: [] });
const ask = (agent: ClientContext, sessionId: string, text: string) =>
  agent.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });

const option = (options: SessionConfigOption[] | null | undefined, id: string) =>
  options?.find((o) => o.id === id);
const answers = (agent: ClientContext, sessionId: string, value: string) =>
  agent.request('session/set_config_option', { sessionId, configId: 'confirmations', value });
const verdict = (decision: string, reason: string): Reply => ({
  text: JSON.stringify({ decision, reason }),
});

test('a turn streams the answer and is stored as an ordinary chat, in the editor project', async () => {
  const e = editor();
  replies = [{ text: 'hello there' }, { text: 'again' }];
  await withAgent(e, async (agent) => {
    const { sessionId } = await open(agent);
    assert.equal((await listForAgent('one')).length, 0, 'an open panel is not a conversation yet');
    assert.deepEqual(await ask(agent, sessionId, 'hi'), { stopReason: 'end_turn' });
    assert.equal(e.said(), 'hello there');
    await ask(agent, sessionId, 'more');
    const { meta, messages } = await readSession('one', sessionId);
    assert.equal(meta.title, 'hi');
    assert.equal(meta.workingDir, cwd);
    assert.deepEqual(
      messages.map((m) => m.content),
      ['hi', 'hello there', 'more', 'again'],
    );
  });
  assert.match(requests[0].messages[0].content, /You are one\./);
  assert.ok(requests[0].messages[0].content.includes(cwd));
  assert.deepEqual(
    requests[1].messages.slice(1).map((m: any) => m.content),
    ['hi', 'hello there', 'more'],
  );
});

test('a gated tool asks the editor, with its diff, and runs once allowed', async () => {
  const e = editor('always');
  writeFileSync(path.join(cwd, 'a.txt'), 'old');
  replies = [
    { tool: { name: 'read_file', args: { path: 'a.txt' } } },
    { tool: { name: 'write', args: { path: 'a.txt', content: 'new' } } },
    { tool: { name: 'write', args: { path: 'a.txt', content: 'newer' } } },
    { text: 'done' },
  ];
  await withAgent(e, async (agent) => {
    const { sessionId } = await open(agent);
    await ask(agent, sessionId, 'change it');
  });
  assert.equal(readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'newer');
  assert.equal(e.asked.length, 1, '"always" covers the second write; read_file never asks');
  assert.deepEqual(e.asked[0].toolCall.content, [
    { type: 'diff', path: path.join(cwd, 'a.txt'), oldText: 'old', newText: 'new' },
  ]);
  const last = e.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1);
  assert.equal(last?.sessionUpdate === 'tool_call_update' && last.status, 'completed');
});

test('a rejected tool does not run', async () => {
  const e = editor('reject');
  replies = [
    { tool: { name: 'write', args: { path: 'b.txt', content: 'x' } } },
    { text: 'ok, no' },
  ];
  await withAgent(e, async (agent) => ask(agent, (await open(agent)).sessionId, 'write'));
  assert.throws(() => readFileSync(path.join(cwd, 'b.txt')));
  assert.equal(e.said(), 'ok, no');
  assert.ok(e.updates.some((u) => u.sessionUpdate === 'tool_call_update' && u.status === 'failed'));
});

test('with the supervisor chosen, what it approves runs and is marked; the doubt is asked', async () => {
  const e = editor('reject');
  replies = [
    { tool: { name: 'write', args: { path: 'b.txt', content: 'x' } } },
    verdict('allow', 'you asked for b'),
    { tool: { name: 'write', args: { path: 'c.txt', content: 'x' } } },
    verdict('ask', 'c was not asked for'),
    { text: 'only b' },
  ];
  await withAgent(e, async (agent) => {
    const { sessionId, configOptions } = await open(agent);
    assert.equal(option(configOptions, 'confirmations')?.currentValue, 'ask');
    const chosen = await answers(agent, sessionId, 'supervisor');
    assert.equal(option(chosen.configOptions, 'confirmations')?.currentValue, 'supervisor');
    await assert.rejects(answers(agent, sessionId, 'always'), /unknown value/);
    await ask(agent, sessionId, 'write b');

    assert.equal(readFileSync(path.join(cwd, 'b.txt'), 'utf8'), 'x');
    assert.throws(() => readFileSync(path.join(cwd, 'c.txt')));
    assert.match(JSON.stringify(e.updates), /The supervisor approved write: you asked for b/);
    assert.equal(e.asked.length, 1);
    const [note, diff] = e.asked[0]!.toolCall.content!;
    assert.match(JSON.stringify(note), /leaves it to you: c was not asked for/);
    assert.equal(diff?.type, 'diff');
    assert.match(JSON.stringify(requests[1].messages), /write b/, 'it reads what the user asked');
    const { messages } = await readSession('one', sessionId);
    assert.deepEqual(
      messages.filter((m) => m.role === 'tool').map((m) => m.supervised),
      [[{ tool: 'write', reason: 'you asked for b' }], undefined],
    );
    // The choice is of this conversation: neither the agent nor another one has it.
    assert.equal((await loadAgents())[0]!.supervisor, undefined);
    assert.equal(option((await open(agent)).configOptions, 'confirmations')?.currentValue, 'ask');

    const again = editor();
    await withAgent(again, (a) => a.request('session/load', { sessionId, cwd, mcpServers: [] }));
    assert.match(JSON.stringify(again.updates), /The supervisor approved write: you asked for b/);
  });
});

test('a conversation starts as the settings say, and its own choice wins over them', async () => {
  await saveAgents([agentConfig('one', { supervisor: { enabled: true } })]);
  const e = editor();
  replies = [
    { tool: { name: 'write', args: { path: 'b.txt', content: 'x' } } },
    { text: 'written' },
    { text: 'bye' },
  ];
  await withAgent(e, async (agent) => {
    const { sessionId, configOptions } = await open(agent);
    assert.equal(option(configOptions, 'confirmations')?.currentValue, 'supervisor');
    await answers(agent, sessionId, 'ask');
    await ask(agent, sessionId, 'write b');
    assert.equal(e.asked.length, 1);
    assert.equal(requests.length, 2, 'nobody else was asked');
    assert.equal(e.asked[0]!.toolCall.content!.length, 1, 'no doubt to tell');

    // An agent that never asks caretaker has nothing to choose.
    const config = await loadConfig();
    await saveConfig({
      ...config,
      providers: [...config.providers, { name: 'cc', endpoint: '', type: 'claude-code' }],
    });
    await saveAgents([agentConfig('one', { provider: 'cc' })]);
    assert.equal(option((await open(agent)).configOptions, 'confirmations'), undefined);
  });
});

test('a change made in caretaker shows in the open conversation at the next message', async () => {
  const e = editor();
  await withAgent(e, async (agent) => {
    const { sessionId } = await open(agent);
    await ask(agent, sessionId, 'hi');
    const shown = () =>
      e.updates.flatMap((u) =>
        u.sessionUpdate === 'config_option_update'
          ? [option(u.configOptions, 'confirmations')?.currentValue]
          : [],
      );
    await ask(agent, sessionId, 'again');
    assert.deepEqual(shown(), ['ask'], 'sent only when something changed');
    await saveAgents([agentConfig('one', { supervisor: { enabled: true } })]);
    await ask(agent, sessionId, 'and now');
    assert.deepEqual(shown(), ['ask', 'supervisor']);
  });
});

const reason = (agent: ClientContext, sessionId: string, value: string) =>
  agent.request('session/set_config_option', { sessionId, configId: 'reasoning', value });

test('the reasoning level is an option of the conversation, starting from the default of its agent', async () => {
  thinking = { deep: { values: ['low', 'medium', 'high'], default: 'medium' } };
  await saveAgents([
    agentConfig('one', { model: 'deep' }),
    agentConfig('two', { model: 'deep', reasoning: 'low' }),
    agentConfig('plain'),
  ]);
  const e = editor();
  await withAgent(e, async (agent) => {
    const { sessionId, configOptions } = await open(agent);
    const shown = option(configOptions, 'reasoning');
    assert.equal(shown?.category, 'thought_level');
    assert.equal(shown?.currentValue, 'automatic');
    assert.deepEqual(
      shown?.type === 'select' && shown.options.map((o) => o.name),
      ['Automatic (medium)', 'low', 'medium', 'high'],
    );
    await ask(agent, sessionId, 'hi');
    assert.equal(requests.at(-1).reasoning_effort, undefined);
    assert.equal(option((await reason(agent, sessionId, 'high')).configOptions, 'reasoning')?.currentValue, 'high');
    await ask(agent, sessionId, 'again');
    assert.equal(requests.at(-1).reasoning_effort, 'high');
    assert.equal((await readSession('one', sessionId)).meta.reasoning, 'high');

    const other = (await open(agent)).sessionId;
    const pick = async (value: string) =>
      (await agent.request('session/set_config_option', { sessionId: other, configId: 'agent', value })).configOptions;
    assert.equal(option(await pick('plain'), 'reasoning'), undefined, 'a model without levels');
    assert.equal(option(await pick('two'), 'reasoning')?.currentValue, 'low');
    await reason(agent, other, 'automatic');
    await ask(agent, other, 'hi');
    assert.equal(requests.at(-1).reasoning_effort, undefined, 'automatic wins over the default');
    assert.equal((await loadAgents()).find((a) => a.id === 'two')?.reasoning, 'low');

    await agent.request('session/load', { sessionId, cwd, mcpServers: [] }).then((r) =>
      assert.equal(option(r.configOptions, 'reasoning')?.currentValue, 'high'),
    );
  });
});

test('a level the model lacks stops nothing and comes back with a model that has it', async () => {
  // What Zed does: it sets the last choice again on every new thread.
  thinking = { shallow: { values: ['low', 'high'] }, deeper: { values: ['low', 'high', 'max'] } };
  await saveAgents([agentConfig('one', { model: 'shallow' })]);
  await withAgent(editor(), async (agent) => {
    const { sessionId } = await open(agent);
    const shown = option((await reason(agent, sessionId, 'max')).configOptions, 'reasoning');
    assert.equal(shown?.currentValue, 'automatic');
    assert.match(shown?.description ?? '', /"max" is not available/);
    assert.deepEqual(await ask(agent, sessionId, 'hi'), { stopReason: 'end_turn' });
    assert.equal(requests.at(-1).reasoning_effort, undefined);
    await saveAgents([agentConfig('one', { model: 'deeper' })]);
    await ask(agent, sessionId, 'now');
    assert.equal(requests.at(-1).reasoning_effort, 'max');
  });
});

test('a provider slow to say its levels does not hold the conversation back', async () => {
  thinking = { slow: { values: ['low', 'high'], after: 1_500 } };
  await saveAgents([agentConfig('one', { model: 'slow' })]);
  const e = editor();
  await withAgent(e, async (agent) => {
    assert.equal(option((await open(agent)).configOptions, 'reasoning'), undefined);
    const sent = () =>
      e.updates.some((u) => u.sessionUpdate === 'config_option_update' && option(u.configOptions, 'reasoning'));
    for (let i = 0; i < 100 && !sent(); i++) await new Promise((r) => setTimeout(r, 30));
    assert.ok(sent(), 'they follow');
  });
});

test('the agent is chosen before the first message and fixed after it', async () => {
  const e = editor();
  replies = [{ text: 'hi' }];
  await withAgent(e, async (agent) => {
    const { sessionId, configOptions } = await open(agent);
    assert.equal(option(configOptions, 'agent')?.currentValue, 'one');
    const pick = (value: string) =>
      agent.request('session/set_config_option', { sessionId, configId: 'agent', value });
    assert.equal(option((await pick('two')).configOptions, 'agent')?.currentValue, 'two');
    await ask(agent, sessionId, 'hi');
    assert.match(requests[0].messages[0].content, /You are two\./);
    await assert.rejects(pick('one'), /cannot be changed/);
    assert.equal((await readSession('two', sessionId)).messages.length, 2);
  });
});

test('--agent names the starting agent; a wrong name or none at all is explained', async () => {
  await withAgent(
    editor(),
    async (agent) => {
      assert.equal(option((await open(agent)).configOptions, 'agent')?.currentValue, 'two');
    },
    'TWO',
  );
  await withAgent(
    editor(),
    (agent) => assert.rejects(open(agent), /no agent named "NOBODY"/),
    'NOBODY',
  );
});

test("without a usable agent the editor is asked to authenticate, which is caretaker's setup", async () => {
  await saveAgents([agentConfig('one', { provider: 'gone' })]);
  const AUTH_REQUIRED = { code: -32000 };
  let setups = 0;
  const setup = async () => {
    setups++;
    await saveAgents([agentConfig('one', { provider: 'gone' }), agentConfig('two')]);
    return true;
  };
  const connect = (
    client: { terminal?: boolean; name?: string; hasBrowser?: boolean },
    op: (agent: ClientContext, methods: any[]) => Promise<void>,
  ) =>
    editor().app.connectWith(createAcpAgent(undefined, setup, client.hasBrowser ?? true), async (agent) => {
      const init: InitializeResponse = await agent.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { auth: { terminal: client.terminal } },
        clientInfo: { name: client.name ?? 'some-ide', version: '1' },
      });
      await op(agent, init.authMethods ?? []);
    });

  await connect({ terminal: true, name: 'zed' }, async (agent, [method]) => {
    assert.equal(method.type, 'terminal');
    assert.deepEqual(method.args, ['--setup']);
    await assert.rejects(open(agent), AUTH_REQUIRED);
    await assert.rejects(agent.request('authenticate', { methodId: 'setup' }), AUTH_REQUIRED);
    assert.equal(setups, 0, 'the terminal does it');
  });
  await connect({ terminal: true, hasBrowser: false }, async (_agent, [method]) => {
    assert.equal(method.type, 'terminal', 'nothing to open: the TUI is the only way');
  });
  await connect({}, async (_agent, [method]) => assert.equal(method.type, undefined));
  // JetBrains can run terminals too, but drops the command's own arguments.
  await connect({ terminal: true }, async (agent, [method]) => {
    assert.equal(method.type, undefined, 'the default type: the agent does it');
    await assert.rejects(open(agent), AUTH_REQUIRED);
    await agent.request('authenticate', { methodId: 'setup' });
    assert.equal(
      option((await open(agent)).configOptions, 'agent')?.currentValue,
      'two',
      'the usable one',
    );
    await agent.request('authenticate', { methodId: 'setup' });
    assert.equal(setups, 1, 'nothing opens once there is an agent');
  });
});

test('cancel stops the turn, and the session goes on', async () => {
  const e = editor();
  replies = [{ hang: true }, { text: 'back' }];
  await withAgent(e, async (agent) => {
    const { sessionId } = await open(agent);
    const turn = ask(agent, sessionId, 'wait');
    while (requests.length === 0) await new Promise((r) => setTimeout(r, 5));
    await assert.rejects(ask(agent, sessionId, 'me too'), /already running/);
    await agent.notify('session/cancel', { sessionId });
    assert.deepEqual(await turn, { stopReason: 'cancelled' });
    assert.deepEqual(await ask(agent, sessionId, 'and now?'), { stopReason: 'end_turn' });
  });
});

test('a conversation is listed by project and drawn again when loaded', async () => {
  const e = editor();
  replies = [
    { tool: { name: 'write', args: { path: 'c.txt', content: 'x' } } },
    { text: 'written' },
    { text: 'still here' },
  ];
  const sessionId = await withAgent(e, async (agent) => {
    const { sessionId } = await open(agent);
    await ask(agent, sessionId, 'write c');
    return sessionId;
  });

  const again = editor();
  await withAgent(again, async (agent) => {
    assert.deepEqual(
      (await agent.request('session/list', { cwd })).sessions.map((s) => s.sessionId),
      [sessionId],
    );
    assert.deepEqual((await agent.request('session/list', { cwd: '/other' })).sessions, []);
    await assert.rejects(
      agent.request('session/load', { sessionId: '../../agents', cwd, mcpServers: [] }),
      /not found/i,
    );
    await agent.request('session/load', { sessionId, cwd, mcpServers: [] });
    assert.deepEqual(
      again.updates.slice(0, 4).map((u) => u.sessionUpdate),
      ['user_message_chunk', 'tool_call', 'tool_call_update', 'agent_message_chunk'],
    );
    await ask(agent, sessionId, 'there?');
  });
  assert.equal(requests.at(-1).messages.at(-1).content, 'there?');
  assert.ok(requests.at(-1).messages.some((m: any) => m.content === 'written'));
});

// The real entry under an isolated home: any stray write on stdout breaks the wire.
test('caretaker acp speaks ACP over stdio', async () => {
  const entry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../index.ts');
  const tsx = createRequire(import.meta.url).resolve('tsx/cli');
  const child = spawn(process.execPath, [tsx, entry, 'acp'], {
    env: process.env,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise<number | null>((r) => child.on('exit', r));
  replies = [{ tool: { name: 'bash', args: { command: 'echo from-bash' } } }, { text: 'done' }];
  const e = editor();
  const stream = ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
  );
  await e.app.connectWith(stream, async (agent) => {
    const init = await agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
    });
    assert.equal(init.agentInfo?.name, 'caretaker');
    await ask(agent, (await open(agent)).sessionId, 'go');
  });
  assert.ok(
    e.updates.some(
      (u) => u.sessionUpdate === 'tool_call_update' && String(u.rawOutput).includes('from-bash'),
    ),
  );
  child.stdin.end();
  assert.equal(await exited, 0, 'leaves with its client');
});

test('/compact shortens the conversation, drawn as the client can', async () => {
  await saveAgents([agentConfig('one', { compaction: { mode: 'off' } })]);
  for (const draws of [true, false]) {
    const e = editor();
    requests = [];
    replies = [{ text: Array.from({ length: 30_000 }, (_, i) => i * 7919).join(' ') }, { text: 'THE NOTE' }, { text: 'after' }];
    await e.app.connectWith(createAcpAgent(), async (agent) => {
      await agent.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: draws ? { session: { compaction: {} } } : {},
      });
      const { sessionId } = await open(agent);
      await ask(agent, sessionId, '/compact');
      assert.match(e.said(), /Nothing to compact/);
      await ask(agent, sessionId, 'hi');
      await ask(agent, sessionId, 'and again, '.repeat(10));
      const before = e.said();
      await ask(agent, sessionId, '/compact the port');
      const done = e.updates.filter((u) => u.sessionUpdate === 'compaction_update');
      assert.equal(requests.length, 3);
      assert.match(JSON.stringify(requests[2].messages.at(-1)), /in particular: the port/);
      const { messages } = await readSession('one', sessionId);
      assert.equal(messages.at(-1)!.role, 'compaction');
      if (draws) {
        assert.deepEqual(done.map((u) => 'status' in u && u.status), ['in_progress', 'completed']);
        assert.equal(new Set(done.map((u) => 'compactionId' in u && u.compactionId)).size, 1);
        assert.match(JSON.stringify(done[1]), /after/);
        assert.equal(e.said(), before);
        const from = e.updates.length;
        await agent.request('session/load', { sessionId, cwd, mcpServers: [] });
        assert.equal(e.updates.slice(from).filter((u) => u.sessionUpdate === 'compaction_update').length, 1);
      } else {
        assert.deepEqual(done, []);
        assert.match(e.said().slice(before.length), /^Conversation compacted: from \d+/);
      }
    });
  }
});
