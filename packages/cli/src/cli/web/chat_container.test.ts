import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'ct-chatbox-'));
const home = join(root, 'home');
const bin = join(root, 'bin');
const work = join(root, 'work');
const other = join(root, 'other');
for (const d of [home, bin, work, other]) mkdirSync(d);
process.env.CARETAKER_HOME = home;
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { __resetFetch, __setFetch, run } from '../../harness/loop.js';
import { bashTool } from '../../harness/tools/builtin/bash.js';
import { tools as registry } from '../../harness/tools/instance.js';
import { listForAgent } from '../../session/index.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import { chatContainerName, checkChatContainers, chooseImage } from './chat_container.js';
import { closeWorktree } from './chat_worktree.js';
import { removeChat } from './chat_retention.js';
import { WebSessionController } from './server.js';

// A stand-in for docker: it keeps the containers in a file and what it was asked in
// another, and runs nothing but caretaker's own checks.
const state = join(root, 'state.json');
const log = join(root, 'log');
writeFileSync(
  join(bin, 'docker'),
  `#!${process.execPath}
const fs = require('fs');
const args = process.argv.slice(2);
const all = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8'));
const save = () => fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify(all));
const label = (c, k) => (c.args.find((a) => a.startsWith(k + '=')) || '').slice(k.length + 1);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (args[0] === 'ps') {
  const f = args[3];
  for (const [n, c] of Object.entries(all)) {
    if (f.startsWith('name=')) { if (new RegExp(f.slice(5)).test(n)) console.log(c.state + ' ' + label(c, 'caretaker.config')); }
    else if (c.args.includes(f.slice(6))) console.log([n, c.state, label(c, 'caretaker.chat')].join('\\t'));
  }
} else if (args[0] === 'run') {
  if (args.includes('broken')) { console.error('no such image'); process.exit(125); }
  all[args[args.indexOf('--name') + 1]] = { state: 'running', args };
  save();
} else if (args[0] === 'rm') { delete all[args[2]]; save(); }
else if (args[0] === 'start') { all[args[1]].state = 'running'; save(); }
else if (args[0] === 'stop') { all[args[3]].state = 'exited'; save(); }
else if (args[0] === 'inspect') console.log(new Date().toISOString());
else if (args[0] === 'exec') console.log('ran in ' + args[args.indexOf('sh') - 1]);
`,
);
chmodSync(join(bin, 'docker'), 0o755);

const posix = { skip: process.platform === 'win32' ? 'the stand-in is a script' : false };
const provider = { name: 'p', endpoint: 'http://x/v1' };
const agentOf = (over: Partial<AgentConfig> = {}): AgentConfig => ({
  id: 'a',
  name: 'A',
  systemPrompt: '',
  provider: 'p',
  model: 'm',
  allowedTools: ['bash', 'invoke_agent'],
  maxTurns: 9,
  chatDocker: { enabled: true, image: 'img' },
  ...over,
});
const child = agentOf({ id: 'child', name: 'Child', allowedTools: ['bash'], chatDocker: undefined });

beforeEach(() => {
  writeFileSync(state, '{}');
  writeFileSync(log, '');
});
after(() => {
  __resetFetch();
  rmSync(root, { recursive: true, force: true });
});

const containers = () => JSON.parse(readFileSync(state, 'utf8')) as Record<string, { state: string; args: string[] }>;
const asked = (what: string) => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]).filter((a) => a[0] === what);

type Call = string | [name: string, args: object];
/** A turn in which the model makes these calls, one after the other. */
async function turn(agent: AgentConfig, calls: Call[], projects: ProjectConfig[] = [], sessionId?: string, worktree = false): Promise<{ results: string[]; system: string; sessionId: string }> {
  writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [provider], projects }));
  writeFileSync(join(home, 'agents.json'), JSON.stringify([agent, child]));
  const left = [...calls];
  let system = '';
  let n = 0;
  __setFetch(async (_url, init) => {
    system = JSON.parse(String(init.body)).messages[0].content;
    const next = left.shift();
    const [name, args] = typeof next === 'string' ? ['bash', { command: next }] : (next ?? []);
    const delta = name ? { tool_calls: [{ index: 0, id: `c${n++}`, function: { name, arguments: JSON.stringify(args) } }] } : { content: 'done' };
    return new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: name ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  const results: string[] = [];
  let id = sessionId;
  const tools = [bashTool, registry.list().find((t) => t.name === 'invoke_agent')!];
  await new WebSessionController({ agent, provider, tools, workingDir: worktree ? agent.workingDir! : work, sessionId }).start('go', {
    onSessionCreated: (created: string) => (id = created),
    onChunk: () => {},
    onThinking: () => {},
    onToolCall: () => {},
    onToolResult: (_id: string, content: string) => results.push(content),
    askConfirm: async () => 'once',
    onError: (m: string) => results.push(`failed: ${m}`),
    onDone: () => {},
  } as never, undefined, undefined, undefined, undefined, undefined, undefined, worktree);
  return { results, system, sessionId: id! };
}

test('a chat without commands makes no container, and the agent knows where its shell is', posix, async () => {
  const { system } = await turn(agentOf(), []);
  assert.deepEqual(containers(), {});
  assert.match(system, /shell: your commands run in a Docker container.*image img/);
});

test('the first command makes the container of the conversation, the next ones use it, sub-agents included', posix, async () => {
  const { results, sessionId } = await turn(agentOf(), ['ls', ['invoke_agent', { name: 'Child', task: 'x' }], 'ls']);
  const name = chatContainerName(sessionId);
  assert.equal(results[0], `[exit 0]\nran in ${name}\n`);
  assert.deepEqual(Object.keys(containers()), [name]);
  assert.equal(asked('run').length, 1);
  // The chat's command and the sub-agent's.
  assert.equal(asked('exec').filter((a) => a.at(-1) === 'ls').length, 2);
  const args = containers()[name]!.args.join(' ');
  assert.ok(args.includes(`-v ${work}:${work} `) && !args.includes('--network') && !args.includes(`-v ${home}:`));
});

test('in a repository the hooks are a copy and the configuration is read-only', posix, async () => {
  mkdirSync(join(work, '.git'));
  writeFileSync(join(work, '.git', 'config'), '');
  try {
    const { sessionId } = await turn(agentOf({ chatDocker: { enabled: true, image: 'img', network: false }, workingDir: other }), ['ls']);
    const args = containers()[chatContainerName(sessionId)]!.args.join(' ');
    const git = join(work, '.git');
    for (const part of [`-v ${git}:${git} `, `-v ${git}/config:${git}/config:ro`, `--tmpfs ${git}/hooks:`, `-v ${other}:${other} `, '--network none']) assert.ok(args.includes(part), part);
  } finally {
    rmSync(join(work, '.git'), { recursive: true });
  }
});

test('a command never falls back to the host', posix, async () => {
  const touch = `touch ${join(work, 'on-host')}`;
  const broken = await turn(agentOf({ chatDocker: { enabled: true, image: 'broken' } }), [touch]);
  assert.match(broken.results[0]!, /was not run.*no such image/s);
  const none = await turn(agentOf({ chatDocker: { enabled: true } }), [touch]);
  assert.match(none.results[0]!, /No Docker image is set/);
  const wide = await turn(agentOf({ workingDir: root }), [touch]);
  assert.match(wide.results[0]!, /too wide/);
  await assert.rejects(run({ agent: agentOf(), provider, tools: [bashTool], prompt: 'x' }), /works only in the chats/);
  await assert.rejects(run({ agent: agentOf(), provider: { ...provider, type: 'acp' }, tools: [], prompt: 'x' }), /does not work yet/);
  assert.equal(existsSync(join(work, 'on-host')), false);
});

test("the project's image goes before the agent's, and a change makes the container again", posix, async () => {
  const project = { id: 'web', name: 'Web', workingDir: work, dockerImage: 'theirs' } as ProjectConfig;
  const first = await turn(agentOf(), ['ls']);
  await turn(agentOf(), ['ls'], [project], first.sessionId);
  assert.deepEqual(asked('run').map((a) => a.at(-2)), ['img', 'theirs']);
  const file = { ...project, dockerImage: './Dockerfile' };
  assert.deepEqual(chooseImage(agentOf(), work, [file]), { image: './Dockerfile', dockerfile: join(work, 'Dockerfile'), ref: 'caretaker-project-web:latest' });
  assert.throws(() => chooseImage(agentOf({ chatDocker: { enabled: true, image: './Dockerfile' } }), work, []), /has none/);
});

test('an idle container stops, starts again when needed, and goes with its conversation', posix, async () => {
  const agent = agentOf();
  const { sessionId } = await turn(agent, ['ls']);
  const name = chatContainerName(sessionId);
  const minute = 60 * 1000;
  await checkChatContainers(Date.now() + 29 * minute);
  assert.equal(containers()[name]!.state, 'running');
  await checkChatContainers(Date.now() + 31 * minute);
  assert.equal(containers()[name]!.state, 'exited');
  await turn(agent, ['ls'], [], sessionId);
  assert.deepEqual([containers()[name]!.state, asked('run').length], ['running', 1]);
  await checkChatContainers(Date.now() + 31 * minute);
  await checkChatContainers(Date.now() + 8 * 24 * 60 * minute);
  assert.deepEqual(containers(), {});

  await turn(agent, ['ls'], [], sessionId);
  await removeChat('a', sessionId);
  assert.deepEqual(containers(), {});
  assert.ok(!(await listForAgent('a')).some((s) => s.meta.id === sessionId));
});

test("a conversation in a worktree: its container has that and the repository's .git, never the user's folder", posix, async () => {
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init');
  writeFileSync(join(repo, 'a'), '');
  git('add', '-A');
  git('commit', '-m', 'x');
  // The image is found by the folder the worktree was made from.
  const project = { id: 'web', name: 'Web', workingDir: repo, dockerImage: 'theirs', bootstrapCommands: ['setup'], teardownCommands: ['clean'] } as ProjectConfig;
  const { sessionId } = await turn(agentOf({ workingDir: repo }), ['ls'], [project], undefined, true);
  const name = chatContainerName(sessionId);
  const { args } = containers()[name]!;
  const mounts = args.filter((_, i) => args[i - 1] === '-v');
  const tree = join(home, 'worktrees', `chat-${sessionId}`);
  const common = join(repo, '.git');
  for (const m of [`${tree}:${tree}`, `${common}:${common}`, ...[join(tree, '.git'), join(common, 'config'), join(common, 'worktrees', `chat-${sessionId}`, 'commondir')].map((p) => `${p}:${p}:ro`)]) assert.ok(mounts.includes(m), m);
  assert.ok(!mounts.includes(`${repo}:${repo}`));
  assert.equal(args.at(-2), 'theirs');
  // One container for the bootstrap and the agent, and the teardown before it goes.
  await closeWorktree('a', sessionId);
  assert.deepEqual(asked('exec').map((a) => a.at(-1)).filter((c) => ['setup', 'ls', 'clean'].includes(c!)), ['setup', 'ls', 'clean']);
  assert.equal(asked('run').length, 1);
  assert.deepEqual([containers(), existsSync(tree)], [{}, false]);
});
