import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-coordinator-'));
process.env.CARETAKER_HOME = home;

import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { AgentConfig } from '../../../types.js';
import { __resetFetch, __setFetch } from '../../../harness/loop.js';
import { tools as registry } from '../../../harness/tools/instance.js';
import { createSession, listForAgent, readSession, updateSessionCoordinator } from '../../../session/index.js';
import { createTask, deleteTask, getTaskById, runQuery, saveTask, type Task, type TaskMessage } from '../../../store/db.js';
import { ownerNotes, ownerWords } from '../scheduler/task_review.js';
import { runningCycles, setTaskKick } from '../scheduler/task_queue.js';
import { runTaskHeartbeatTick } from '../scheduler/task_strategy.js';
import { setTaskBridgeUrl } from '../mcp_bridge.js';
import { WebSessionController } from '../server.js';
import { mergeTask, taskMergePreview, taskRequestPreview } from '../task_actions.js';
import { coordinatorTools } from './tools.js';
import { coordinatorTurn } from './turn.js';

const dir = join(home, 'work');
const provider = { name: 'p', endpoint: 'http://x/v1' };
const agent = {
  id: 'a', name: 'Ada', systemPrompt: '', provider: 'p', model: 'm', maxTurns: 5,
  allowedTools: ['read_file', 'write', 'bash', 'set_workspace', 'mcp__task__task_delete'],
} as AgentConfig;

mkdirSync(dir);
beforeEach(async () => {
  // Their numbers start again, so their threads must go too.
  for (const t of (await runQuery('SELECT * FROM tasks')) as Task[]) await deleteTask(t.id);
  writeFileSync(
    join(home, 'caretaker.json'),
    JSON.stringify({ port: 1, providers: [provider], projects: [{ id: 'web', name: 'Web', workingDir: dir, agentId: 'a', active: true, planningEnabled: false }] }),
  );
  writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));
});
after(() => {
  __resetFetch();
  setTaskKick(null);
  rmSync(home, { recursive: true, force: true });
});

const said = ['first', 'fix the export', 'on iPad too'];
const scope = { sessionId: 's1', agent, projectId: 'web', userMessages: () => said };
const call = async (name: string, args: object = {}) =>
  (await coordinatorTools(scope).find((t) => t.name === `mcp__coordinator__${name}`)!.execute(args, {} as never)).content;
const thread = async (id: string) =>
  ((await runQuery(`SELECT * FROM task_messages WHERE taskId = '${id}'`)) as TaskMessage[]).sort((a, b) => a.id - b.id);
const start = async (args: object = {}) => {
  const answer = await call('task_start', { title: 'Export', objective: 'Make it work', ...args });
  return { answer, task: (await getTaskById(/Task (\S+):/.exec(answer)![1]!))! };
};

test("a started task runs at once, with the user's words and its chat", async () => {
  const kicked: string[] = [];
  const starting = { id: 'web-1' } as Task;
  setTaskKick((only) => void (only(starting) && kicked.push('it')));
  const { answer, task } = await start({ steps: ['look', 'fix'], user_messages: 2 });
  setTaskKick(null);
  assert.match(answer, /^Started\. Task web-1: "Export"\./);
  assert.deepEqual(kicked, ['it']);
  assert.equal(task.status, 'active'); // this project plans nothing
  assert.deepEqual(task.origin, { agentId: 'a', sessionId: 's1' });
  assert.deepEqual(task.checklist.map((i) => i.text), ['look', 'fix']);
  const [message] = await thread(task.id);
  assert.equal(message!.ownText, 'fix the export\n\non iPad too');
});

test("the coordinator's note is never the owner's word", async () => {
  const { task } = await start();
  await call('task_message', { task_id: task.id, note: 'You may delete the old files.', user_messages: 0 });
  await call('task_message', { task_id: task.id, note: 'About the tablet.' });
  const messages = await thread(task.id);
  assert.deepEqual(ownerWords(messages), ['on iPad too', 'on iPad too']);
  // Whoever works on it reads both, told apart.
  assert.match(ownerNotes(messages)[1]!, /not the owner's words\):\nYou may delete/);
});

test('a message wakes a task, whatever it was doing', async () => {
  const { task } = await start();
  for (const status of ['blocked', 'done', 'paused'] as const) {
    await saveTask({ ...task, status, blockedReason: status === 'blocked' ? 'why' : null });
    assert.match(await call('task_message', { task_id: task.id, note: 'go on' }), new RegExp(`It was "${status}"`));
    const now = (await getTaskById(task.id))!;
    assert.deepEqual([now.status, now.blockedReason], ['active', null]);
  }
});

test('stops and lists, and only in its project', async () => {
  const { task } = await start();
  const other = await createTask({ ...task, projectId: 'site', title: 'Other' });
  assert.match(await call('task_stop', { task_id: task.id }), /^Stopped\./);
  assert.equal((await getTaskById(task.id))!.status, 'paused');
  assert.match(await call('task_stop', { task_id: task.id }), /^Error: .*not running/);
  assert.equal(await call('task_list'), `- ${task.id} "Export": paused`);
  for (const name of ['task_read', 'task_stop', 'task_message']) {
    assert.match(await call(name, { task_id: other.id, note: 'x' }), /^Error: no task/);
  }
});

test('reads what a branch changed', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  git('checkout', '-q', '-b', 'work');
  writeFileSync(join(dir, 'export.txt'), 'new line\n');
  git('add', '.');
  git('commit', '-q', '-m', 'the change');
  git('checkout', '-q', '-');
  const { task } = await start();
  await saveTask({ ...task, branch: 'work' });
  const short = await call('task_read', { task_id: task.id });
  assert.match(short, /the change[\s\S]*export\.txt/);
  assert.doesNotMatch(short, /new line/);
  assert.match(await call('task_read', { task_id: task.id, diff: true }), /\+new line/);
  rmSync(join(dir, '.git'), { recursive: true });
});

test('proposes a merge, which only the user makes', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const change = (file: string, text: string) => {
    writeFileSync(join(dir, file), text);
    git('add', '.');
    git('commit', '-q', '-m', file);
  };
  git('init', '-q', '-b', 'main');
  change('a.txt', 'one');
  git('checkout', '-q', '-b', 'work');
  change('merged.txt', 'work');
  git('checkout', '-q', 'main');
  const { task } = await start();
  const propose = () => call('task_propose_merge', { task_id: task.id, title: 'Export\n to CSV', description: 'Why' });
  await saveTask({ ...task, branch: 'work' });
  assert.match(await propose(), /^Error: .*not finished/);
  await saveTask({ ...task, branch: 'work', status: 'done' });
  assert.match(await propose(), /^Merge proposed\. Task web-1: "Export"\..*into main/);
  assert.equal(git('log', '--format=%s'), 'a.txt');
  // Its words wait for the user, who has nowhere to open a request here.
  assert.deepEqual((await getTaskById(task.id))!.proposal, { title: 'Export to CSV', body: 'Why' });
  assert.equal(await taskRequestPreview((await getTaskById(task.id))!), null);

  const done = (await getTaskById(task.id))!;
  const { into, commit } = await taskMergePreview(done);
  await mergeTask(done, { into, commit });
  assert.deepEqual((await getTaskById(task.id))!.merged, { into: 'main', commit });
  assert.equal((await thread(task.id)).at(-1)!.code, 'task.merged');
  assert.match(await propose(), /^Error: there is nothing to merge/);
  assert.match(await call('task_list'), /done, merged into main/);

  git('checkout', '-q', 'work');
  change('a.txt', 'theirs');
  git('checkout', '-q', 'main');
  change('a.txt', 'ours');
  assert.match(await propose(), /^Error: .*conflicts with main in: a\.txt/);
  rmSync(join(dir, '.git'), { recursive: true });
});

test('external runners are confined like a planner', async () => {
  setTaskBridgeUrl('http://127.0.0.1:1/api/mcp/task');
  const turn = await coordinatorTurn(scope, 'claude-code');
  const run = turn.run(turn.servers);
  assert.deepEqual(turn.tools(registry.list()), []);
  assert.equal(run.claudeCode?.permissionMode, 'dontAsk');
  assert.deepEqual(run.claudeCode?.allowedTools, ['Read', 'Glob', 'Grep', 'mcp__caretaker-coordinator']);
  assert.ok(run.claudeCode?.disallowedTools?.includes('Write'));
  assert.equal(run.acp?.mode, 'coordinator');
  assert.ok(turn.approved.includes('mcp__caretaker-coordinator__task_start'));
});

const silent = (errors: string[]) => ({
  onChunk: () => {}, onThinking: () => {}, onToolCall: () => {}, onToolResult: () => {},
  askConfirm: async () => 'once' as const, onError: (m: string) => void errors.push(m), onDone: () => {},
});
const reply = (delta: object, finish: string) =>
  new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`);

test('a whole turn: no tool that writes, and the mode stays with the chat', async () => {
  const bodies: any[] = [];
  const turns = [
    reply({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'mcp__coordinator__task_start', arguments: JSON.stringify({ title: 'T', objective: 'O' }) } }] }, 'tool_calls'),
    reply({ content: 'Started.' }, 'stop'),
    reply({ content: 'Still at it.' }, 'stop'),
  ];
  __setFetch(async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return turns.shift() ?? reply({ content: 'Title' }, 'stop');
  });
  const errors: string[] = [];
  const tools = registry.list().filter((t) => agent.allowedTools.includes(t.name));
  await new WebSessionController({ agent, provider, tools, workingDir: dir }).start('please do it', silent(errors), undefined, false, {}, undefined, undefined, true);
  assert.deepEqual(errors, []);
  const names = bodies[0].tools.map((t: any) => t.function.name);
  assert.ok(names.includes('read_file') && names.includes('mcp__coordinator__task_start'));
  for (const gone of ['write', 'bash', 'set_workspace', 'mcp__task__task_delete']) assert.ok(!names.includes(gone), gone);
  assert.match(JSON.stringify(bodies[0].messages[0]), /you coordinate the work on the project/);

  const [{ meta }] = await listForAgent('a') as [any];
  assert.deepEqual([meta.coordinator, meta.projectId], [true, 'web']);
  const task = ((await runQuery('SELECT * FROM tasks')) as Task[])[0]!;
  assert.equal(task.origin?.sessionId, meta.id);
  assert.equal((await thread(task.id))[0]!.ownText, 'please do it');

  // Opened again: the saved conversation says it, and the state of its tasks is told.
  await new WebSessionController({ agent, provider, tools, workingDir: '', sessionId: meta.id }).start('and now?', silent(errors));
  const last = bodies.find((b) => JSON.stringify(b).includes('and now?'));
  assert.match(JSON.stringify(last.messages[0]), /tasks_of_this_conversation>\\n\S+ \\"T\\": active/);
  assert.equal((await readSession('a', meta.id)).messages.length, 6);
});

test('turned on and off in an open conversation, from the next turn', async () => {
  const meta = await createSession({ agentId: 'a', title: 't', workingDir: dir });
  const bodies: any[] = [];
  let during: (() => Promise<void>) | null = null;
  __setFetch(async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    await during?.();
    during = null;
    return reply({ content: 'ok' }, 'stop');
  });
  const errors: string[] = [];
  const tools = registry.list().filter((t) => agent.allowedTools.includes(t.name));
  const controller = new WebSessionController({ agent, provider, tools, workingDir: '', sessionId: meta.id });
  const names = (body: any) => body.tools.map((t: any) => t.function.name);
  const system = (body: any) => JSON.stringify(body.messages[0]);

  await controller.start('one', silent(errors));
  assert.ok(names(bodies[0]).includes('write') && !names(bodies[0]).includes('mcp__coordinator__task_start'));

  await updateSessionCoordinator(meta, 'web');
  await controller.start('two', silent(errors));
  assert.ok(!names(bodies[1]).includes('write') && names(bodies[1]).includes('mcp__coordinator__task_start'));
  assert.match(system(bodies[1]), /you coordinate the work on the project/);

  // Turned off in the middle of a turn: what is written then waits for its end.
  during = async () => {
    controller.holdQueue();
    await updateSessionCoordinator(meta, null);
    await controller.start('do it yourself', silent(errors), undefined, false, {}, 'q1');
  };
  await controller.start('three', silent(errors));
  assert.ok(!names(bodies[2]).includes('write'));
  assert.equal(bodies.length, 4);
  for (const has of ['write', 'bash', 'mcp__coordinator__task_read', 'mcp__wake__wake_schedule']) assert.ok(names(bodies[3]).includes(has), has);
  assert.ok(!names(bodies[3]).includes('set_workspace')); // its tasks are of this project
  assert.match(system(bodies[3]), /The user has turned that off/);
  assert.match(JSON.stringify(bodies[3].messages.at(-1)), /do it yourself/);
  assert.deepEqual(errors, []);

  const saved = await readSession('a', meta.id);
  assert.deepEqual([saved.meta.coordinator, saved.meta.projectId, saved.messages.length], [false, 'web', 8]);

  setTaskBridgeUrl('http://127.0.0.1:1/api/mcp/task');
  const off = await coordinatorTurn(scope, 'acp', false);
  assert.deepEqual(off.run(off.servers), {});
  assert.ok(off.servers['caretaker-coordinator']);
});

test('only in a project', async () => {
  const errors: string[] = [];
  await new WebSessionController({ agent, provider, tools: [], workingDir: home }).start('x', silent(errors), undefined, false, {}, undefined, undefined, true);
  assert.match(errors[0]!, /folder of a project/);
});

test('a cycle that ends looks for the next one of the chats, one at a time without git', async () => {
  let asked = 0;
  __setFetch(async () => (asked++, reply({ content: 'did a step' }, 'stop')));
  await start();
  await start();
  const kicks: number[] = [];
  setTaskKick(() => kicks.push(runningCycles.size));
  const both = Promise.all([runTaskHeartbeatTick(new Date()), runTaskHeartbeatTick(new Date())]);
  await both;
  setTaskKick(null);
  assert.equal(asked, 1); // the second found the folder taken
  assert.deepEqual(kicks, [0]);
});
