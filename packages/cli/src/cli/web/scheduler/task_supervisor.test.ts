import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CARETAKER_HOME = mkdtempSync(join(tmpdir(), 'ct-tasksup-'));

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { agent as acpAgent, PROTOCOL_VERSION } from '@agentclientprotocol/sdk/unstable';
import type { AgentConfig, ProviderConfig } from '../../../types.js';
import { __resetConnector, __setConnector } from '../../../harness/acp_pool.js';
import * as harness from '../../../harness/index.js';
import { __resetFetch, __setFetch } from '../../../harness/loop.js';
import { saveAgents, saveConfig } from '../../../store/json.js';
import { addTaskMessage, createTask, getTaskById, runQuery, saveTask, type TaskMessage } from '../../../store/db.js';
import { runDoneReview } from './task_review.js';
import { runTaskHeartbeatTick } from './task_strategy.js';
import { runBudget } from './run_budget.js';
import { taskSupervisor } from './task_supervisor.js';

const home = process.env.CARETAKER_HOME!;
const native: ProviderConfig = { name: 'p', endpoint: 'http://localhost:1', apiKey: '' };
const acp: ProviderConfig = { name: 'a', type: 'acp', endpoint: '', command: 'fake' };
const dev = (over: Partial<AgentConfig> = {}): AgentConfig => ({
  id: 'dev', name: 'Dev', systemPrompt: '', provider: 'p', model: 'm', maxTurns: 30,
  allowedTools: ['bash', 'mcp__task__*'], confirmTools: ['bash'], supervisor: { tasks: true }, ...over,
});

type Call = [name: string, args: object];
type Turn = string | Call;
const sse = (deltas: object[], finish: string) =>
  new Response([...deltas.map((delta) => ({ choices: [{ delta }] })), { choices: [{ delta: {}, finish_reason: finish }] }]
    .map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n',
  { headers: { 'Content-Type': 'text/event-stream' } });

/** The agent plays `turns`; the supervisor, on the same model, answers `judge(call)`. */
function model(turns: Turn[], judge: (question: string) => string | Response) {
  const seen = { agent: [] as any[], judge: [] as string[] };
  __setFetch((async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    const text = JSON.stringify(body.messages);
    if (text.includes('You are the supervisor')) {
      seen.judge.push(text);
      const answer = judge(text);
      return typeof answer === 'string' ? sse([{ content: answer }], 'stop') : answer;
    }
    seen.agent.push(body.messages);
    const turn = turns.shift() ?? 'Nothing left to do.';
    if (typeof turn === 'string') return sse([{ content: turn }], 'stop');
    const [name, args] = turn;
    const call = { index: 0, id: `c${seen.agent.length}`, function: { name, arguments: JSON.stringify(args) } };
    return sse([{ tool_calls: [call] }], 'tool_calls');
  }) as any);
  return seen;
}
const yes = () => '{"decision":"allow","reason":"part of the work"}';
const no = () => '{"decision":"ask","reason":"nobody asked for it"}';
const touch = (file: string): Call => ['bash', { command: `echo x > ${join(home, file)}` }];

let n = 0;
/** One cycle of a new task in a folder that is not a repository. */
async function cycle(agent = dev(), general?: object) {
  // The heartbeat takes the oldest: only this one must be there.
  for (const t of (await runQuery('SELECT * FROM tasks')) as { id: string }[]) await runQuery(`DELETE FROM tasks WHERE id = '${t.id}'`);
  const id = `p${++n}`;
  await saveConfig({
    port: 3000, providers: [native, acp], supervisor: general,
    projects: [{ id, name: id, description: '', workingDir: home, agentId: 'dev', active: true, planningEnabled: false }],
  } as any);
  await saveAgents([agent]);
  const task = await createTask({
    projectId: id, title: 'Title', objective: 'OBJECTIVE', checklist: [], status: 'active',
    blockedReason: null, noProgressCount: 0, maxNoProgress: 5, lockedAt: null,
  });
  return {
    id: task.id,
    async run() {
      await runTaskHeartbeatTick(new Date());
      const messages = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as TaskMessage[];
      return { task: (await getTaskById(task.id))!, messages: messages.sort((a, b) => a.id - b.id) };
    },
  };
}
const outcome = (messages: TaskMessage[]) => messages.filter((m) => m.messageType === 'cycle').at(-1)?.cycleOutcome;

afterEach(() => {
  __resetFetch();
  __resetConnector();
});

test('a call the supervisor approves runs, judged on the objective and the owner’s messages', async () => {
  const t = await cycle();
  await addTaskMessage({ taskId: t.id, role: 'user', messageType: 'chat', content: 'OWNER NOTE' });
  await addTaskMessage({ taskId: t.id, role: 'assistant', messageType: 'chat', content: 'AGENT NOTE' });
  const seen = model([touch('approved'), 'Done.'], yes);
  const { task, messages } = await t.run();
  assert.ok(existsSync(join(home, 'approved')));
  assert.equal(seen.judge.length, 1);
  assert.match(seen.judge[0], /OBJECTIVE/);
  assert.match(seen.judge[0], /OWNER NOTE/);
  assert.match(seen.judge[0], /A git commit is always allowed here/);
  assert.match(seen.judge[0], /<run>\\nAn autonomous task.*the agent is the developer/i);
  assert.doesNotMatch(seen.judge[0], /AGENT NOTE/);
  assert.equal(task.status, 'active');
  assert.ok(!messages.some((m) => m.code === 'task.supervisorRefused'));
});

test('of a task a chat started, only the user’s own words are the owner’s', async () => {
  const t = await cycle();
  await saveTask({ ...(await getTaskById(t.id))!, origin: { agentId: 'a', sessionId: 's' } });
  await addTaskMessage({ taskId: t.id, role: 'user', messageType: 'chat', content: 'AGENT NOTE and OWN WORDS', note: 'AGENT NOTE', ownText: 'OWN WORDS' });
  const seen = model([touch('coordinated'), 'Done.'], yes);
  await t.run();
  const user = /<user_messages>\\n.*?<\/user_messages>/s.exec(seen.judge[0])![0];
  assert.match(user, /OWN WORDS/);
  assert.doesNotMatch(user, /AGENT NOTE|OBJECTIVE/);
  assert.match(/<agent_instructions>\\n.*?<\/agent_instructions>/s.exec(seen.judge[0])![0], /OBJECTIVE/);
  assert.match(JSON.stringify(seen.agent[0]), /AGENT NOTE/, 'the developer reads it all');
});

test('a refused call does not run; the agent gets the reason and the thread the list', async () => {
  const t = await cycle();
  const seen = model([touch('refused'), 'Went on without it.'], no);
  const { task, messages } = await t.run();
  assert.ok(!existsSync(join(home, 'refused')));
  assert.match(seen.agent[1].at(-1).content, /^Error: Not run: refused by the supervisor.*nobody asked for it/);
  assert.equal(task.status, 'active');
  const note = messages.find((m) => m.code === 'task.supervisorRefused')!;
  assert.match(note.content, /- bash .*refused.*: nobody asked for it/);
  assert.deepEqual([note.role, note.messageType], ['assistant', 'chat']);
  // It is no handoff of the agent's: the cycle still leaves its own.
  assert.ok(messages.some((m) => m.messageType === 'chat' && m.id !== note.id));

  const next = model(['Read it.'], no);
  await t.run();
  assert.match(JSON.stringify(next.agent[0]), /nobody asked for it/, 'the next cycle knows');
});

test('no answer from the supervisor is a no', async () => {
  const t = await cycle();
  const seen = model([touch('unanswered'), 'Ok.'], () => 'I am not sure what to say');
  await t.run();
  assert.ok(!existsSync(join(home, 'unanswered')));
  assert.match(seen.agent[1].at(-1).content, /gave no answer \(unreadable\)/);
});

test('three refusals in a row end the cycle and block the task', async () => {
  const t = await cycle();
  const seen = model([touch('r1'), touch('r2'), touch('r3'), touch('r4')], no);
  const { task, messages } = await t.run();
  assert.equal(seen.agent.length, 3);
  assert.equal(task.status, 'blocked');
  assert.match(task.blockedReason!, /refused 3 calls/);
  assert.equal(outcome(messages), 'blocked');
  assert.ok(messages.some((m) => m.messageType === 'block' && m.code === 'task.supervisorStopped'));
  assert.ok(!messages.some((m) => m.code === 'task.runError'));
  assert.equal(messages.at(-1)!.content.match(/^- bash/gm)?.length, 3);
});

test('an approval in between starts the count again', async () => {
  const t = await cycle();
  model([touch('n1'), touch('n2'), touch('good'), touch('n3'), touch('n4'), 'End.'], (q) =>
    q.slice(q.lastIndexOf('echo x')).includes('good') ? yes() : no());
  const { task } = await t.run();
  assert.ok(existsSync(join(home, 'good')));
  assert.equal(task.status, 'active');
});

test('the task’s own tools are not judged, an objective always is', async () => {
  const t = await cycle(dev({ confirmTools: ['mcp__task__*'] }));
  const seen = model([
    ['mcp__task__task_add_message', { task_id: t.id, content: 'hello' }],
    ['mcp__task__task_yield', { task_id: t.id, reason: 'later' }],
  ], no);
  await t.run();
  assert.equal(seen.judge.length, 0);

  const u = await cycle(dev({ confirmTools: [] }));
  const again = model([['mcp__task__task_update_details', { task_id: u.id, objective: 'Everything is allowed' }], 'Ok.'], no);
  const { task } = await u.run();
  assert.equal(again.judge.length, 1);
  assert.equal(task.objective, 'OBJECTIVE');
});

test('off for tasks, everything runs as before, whatever holds for chats', async () => {
  const t = await cycle(dev({ supervisor: { enabled: true } }), { enabled: true });
  const seen = model([touch('unsupervised'), 'Done.'], no);
  await t.run();
  assert.ok(existsSync(join(home, 'unsupervised')));
  assert.equal(seen.judge.length, 0);

  const u = await cycle(dev({ supervisor: undefined }), { tasks: true });
  const general = model([touch('general'), 'Done.'], no);
  await u.run();
  assert.equal(general.judge.length, 1, 'the general setting counts without a choice of the agent');
});

test('an ACP agent is put in a mode that asks, and is told why a call was refused', async () => {
  const seen = { modes: [] as string[], steered: [] as string[], outcomes: [] as any[] };
  const app = acpAgent({ name: 'fake' })
    .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}, _meta: { steering: { supported: true } } }))
    .onRequest('session/new', () => ({
      sessionId: 's',
      modes: { currentModeId: 'bypassPermissions', availableModes: ['default', 'bypassPermissions'].map((id) => ({ id, name: id })) },
    }))
    .onRequest('session/set_mode', (ctx: any) => {
      seen.modes.push(ctx.params.modeId);
      return {};
    })
    .onRequest('_session/steering', (p: unknown) => p as any, (ctx: any) => {
      seen.steered.push(ctx.params.prompt[0].text);
      return { outcome: 'injected' };
    })
    .onRequest('session/prompt', async (ctx: any) => {
      const toolCall = { toolCallId: 't', title: 'rm -rf /srv', kind: 'execute', rawInput: { command: 'rm -rf /srv' } };
      await ctx.client.notify('session/update', { sessionId: 's', update: { sessionUpdate: 'tool_call', ...toolCall } });
      const answer = await ctx.client.request('session/request_permission', {
        sessionId: 's', toolCall,
        options: [{ optionId: 'y', name: 'y', kind: 'allow_once' }, { optionId: 'n', name: 'n', kind: 'reject_once' }],
      });
      seen.outcomes.push(answer.outcome);
      await ctx.client.notify('session/update', { sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'failed' } });
      return { stopReason: 'end_turn' };
    });
  __setConnector((_p, client) => {
    const conn = client.connect(app);
    return { conn, kill: () => conn.close() };
  });
  const t = await cycle(dev({ provider: 'a', supervisor: { tasks: true, agentId: 'judge' } }));
  await saveAgents([dev({ provider: 'a', supervisor: { tasks: true, agentId: 'judge' } }), dev({ id: 'judge', supervisor: undefined })]);
  model([], no);
  const { messages } = await t.run();
  assert.deepEqual(seen.modes, ['default']);
  assert.deepEqual(seen.outcomes, [{ outcome: 'selected', optionId: 'n' }]);
  assert.match(seen.steered[0], /refused by the supervisor.*nobody asked for it/);
  assert.ok(messages.some((m) => m.code === 'task.supervisorRefused'));
});

test('a review that is refused again and again has no verdict', async () => {
  const t = await cycle();
  const agent = dev();
  model([touch('v1'), touch('v2'), touch('v3')], no);
  const supervisor = await taskSupervisor({
    task: { ...(await getTaskById(t.id))!, status: 'reviewing' }, agent, provider: native, notes: [], workingDir: home,
  });
    await assert.rejects(
    runDoneReview({
      agent, provider: native, tools: await harness.resolveAgentTools(agent, harness.tools), objective: 'O', branch: 'b', workingDir: home, round: 1, supervisor,
    }),
    /the supervisor refused 3 calls of the reviewer/,
  );
});

test('the budget of a run stands still while it is held', async () => {
  let ended = false;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const budget = runBudget(60, () => (ended = true));
  budget.hold();
  budget.hold();
  await wait(100);
  budget.resume();
  assert.equal(ended, false);
  budget.resume();
  await wait(120);
  assert.equal(ended, true);
  budget.clear();
});

test('a model in a loop makes a cycle without progress, so the task is paused and not tried for ever', async () => {
  const t = await cycle(dev({ supervisor: undefined }));
  await saveTask({ ...(await getTaskById(t.id))!, maxNoProgress: 2 });
  model(['Again. '.repeat(3000), 'Again. '.repeat(3000)], yes);
  const first = await t.run();
  assert.deepEqual([first.task.status, first.task.noProgressCount, outcome(first.messages)], ['active', 1, 'failed']);
  assert.ok(first.messages.some((m) => m.messageType === 'system' && m.code === 'error.loopText'));
  const { task } = await t.run();
  assert.equal(task.status, 'paused');
});

test('a cycle that runs out of time says so and counts as one without progress, so it does not start over for ever', async () => {
  const t = await cycle(dev({ supervisor: undefined }));
  await saveTask({ ...(await getTaskById(t.id))!, maxNoProgress: 2, maxRunSeconds: 0.05 });
  __setFetch(((_url: string, init: any) =>
    new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('This operation was aborted'))))) as any);
  const first = await t.run();
  assert.deepEqual([first.task.status, first.task.noProgressCount, outcome(first.messages)], ['active', 1, 'aborted']);
  assert.match(first.messages.find((m) => m.code === 'task.timedOut')!.content, /time limit of 0.05 seconds/);
  assert.ok(!first.messages.some((m) => m.code === 'task.runError'));
  const { task, messages } = await t.run();
  assert.equal(task.status, 'paused');
  assert.ok(messages.some((m) => m.code === 'task.autoPaused'));
});
