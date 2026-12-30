import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-supervised-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConfig, SupervisedCall, SupervisorConfig } from '../../types.js';
import type { SupervisorDoubt } from 'webview-ui/bridge';
import { __resetFetch, __setFetch } from '../../harness/loop.js';
import type { Tool } from '../../harness/index.js';
import { tools as registry } from '../../harness/tools/instance.js';
import { listForAgent, readSession } from '../../session/index.js';
import { WebSessionController } from './server.js';

after(() => {
  __resetFetch();
  rmSync(home, { recursive: true, force: true });
});

type Answer = { text: string } | { call: [name: string, args: object] };
const provider = { name: 'p', endpoint: 'http://x/v1' };
const agentOf = (over: Partial<AgentConfig>): AgentConfig => ({
  id: 'a',
  name: 'A',
  systemPrompt: '',
  provider: 'p',
  model: 'worker',
  allowedTools: ['act'],
  confirmTools: ['act'],
  maxTurns: 5,
  ...over,
});

/** One turn in a real controller. `agent` answers in order, `judge` to the supervisor. */
async function chat(p: {
  supervisor?: SupervisorConfig;
  agent?: Partial<AgentConfig>;
  answers: Answer[];
  judge?: string;
  decision?: 'once' | 'always' | 'reject';
}) {
  const agent = agentOf(p.agent ?? {});
  writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [provider], supervisor: p.supervisor }));
  writeFileSync(join(home, 'agents.json'), JSON.stringify([agent, agentOf({ id: 'child', name: 'Child', model: 'child', allowedTools: ['list_agents'], confirmTools: ['list_agents'] })]));
  const answers = [...p.answers];
  const judged: string[] = [];
  let n = 0;
  __setFetch(async (_url, init) => {
    const body = JSON.stringify(JSON.parse(String(init.body)).messages);
    const isJudge = body.includes('You are the supervisor');
    if (isJudge) judged.push(body);
    const a: Answer = isJudge ? { text: p.judge ?? '' } : (answers.shift() ?? { text: 'done' });
    const delta =
      'text' in a
        ? { content: a.text }
        : { tool_calls: [{ index: 0, id: `c${n++}`, function: { name: a.call[0], arguments: JSON.stringify(a.call[1]) } }] };
    const chunk = { choices: [{ delta, finish_reason: 'text' in a ? 'stop' : 'tool_calls' }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
  const ran: unknown[] = [];
  const act: Tool = {
    name: 'act',
    description: '',
    parameters: { type: 'object' },
    execute: async (args) => {
      ran.push(args);
      return { content: 'ok' };
    },
  };
  const cards: Array<SupervisorDoubt | undefined> = [];
  const approvals: Array<[string, SupervisedCall]> = [];
  const errors: string[] = [];
  const invokeAgent = registry.list().find((t) => t.name === 'invoke_agent')!;
  const controller = new WebSessionController({ agent, provider, tools: [act, invokeAgent], workingDir: home });
  await controller.start('please act', {
    onChunk: () => {},
    onThinking: () => {},
    onToolCall: () => {},
    onToolResult: () => {},
    askConfirm: async (_id, _tool, _args, doubt) => {
      cards.push(doubt);
      return p.decision ?? 'once';
    },
    onSupervised: (id, approval) => approvals.push([id, approval]),
    onError: (m) => errors.push(m),
    onDone: () => {},
  });
  assert.deepEqual(errors, []);
  const [last] = await listForAgent('a');
  const saved = (await readSession('a', last.meta.id)).messages.flatMap((m) => m.supervised ?? []);
  return { ran, cards, approvals, judged, saved };
}

const call = (x: number): Answer => ({ call: ['act', { x }] });
const ALLOW = '{"decision":"allow","reason":"asked for"}';

test('off by default: the usual card, and no model call', async () => {
  const r = await chat({ answers: [call(1)], judge: ALLOW });
  assert.deepEqual([r.cards, r.judged.length, r.ran.length], [[undefined], 0, 1]);
});

test('an approval runs the call without a card, and is saved with it', async () => {
  const r = await chat({ supervisor: { enabled: true, rules: 'MY RULE' }, answers: [call(1), call(2)], judge: ALLOW });
  const approval = { tool: 'act', reason: 'asked for' };
  assert.deepEqual(r.cards, []);
  assert.equal(r.ran.length, 2);
  assert.deepEqual(r.approvals, [['c0', approval], ['c1', approval]]);
  assert.deepEqual(r.saved, [approval, approval]);
  assert.match(r.judged[0], /MY RULE/);
  assert.match(r.judged[0], /please act/);
  assert.doesNotMatch(r.judged[0], /#1 CALL/); // the pending call is not a past one
  assert.match(r.judged[1], /#1 CALL/);
});

test('a doubt is a card with its reason; a refusal is told to the supervisor', async () => {
  const r = await chat({
    supervisor: { enabled: true },
    answers: [call(1), call(2)],
    judge: '{"decision":"ask","reason":"not asked for"}',
    decision: 'reject',
  });
  assert.deepEqual(r.cards, [{ reason: 'not asked for' }, { reason: 'not asked for' }]);
  assert.equal(r.ran.length, 0);
  assert.match(r.judged[1], /REFUSED BY THE USER/);
});

test('without a readable answer, the card says so', async () => {
  const r = await chat({ supervisor: { enabled: true }, answers: [call(1)], judge: 'hm' });
  assert.deepEqual(r.cards, [{ reason: '', failed: 'unreadable' }]);
});

test("the agent's own choice wins; a supervisor that does not exist is a card", async () => {
  const off = await chat({ supervisor: { enabled: true }, agent: { supervisor: { enabled: false } }, answers: [call(1)], judge: ALLOW });
  assert.deepEqual([off.cards, off.judged.length], [[undefined], 0]);
  const gone = await chat({ supervisor: { enabled: true, agentId: 'gone' }, answers: [call(1)], judge: ALLOW });
  assert.deepEqual(gone.cards, [{ reason: '', failed: 'unavailable' }]);
});

test("a sub-agent's call is judged too, and marked on the call that ran it", async () => {
  const r = await chat({
    supervisor: { enabled: true },
    agent: { allowedTools: ['invoke_agent'], confirmTools: [] },
    answers: [{ call: ['invoke_agent', { name: 'Child', task: 'go' }] }, { call: ['list_agents', {}] }],
    judge: ALLOW,
  });
  assert.deepEqual(r.cards, []);
  assert.equal(r.judged.length, 1);
  assert.deepEqual(r.approvals, [['c0', { tool: 'list_agents', reason: 'asked for' }]]);
  assert.deepEqual(r.saved, [{ tool: 'list_agents', reason: 'asked for' }]);
});
