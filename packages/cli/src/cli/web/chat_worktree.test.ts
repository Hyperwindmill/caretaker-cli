import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ct-chatwt-')));
const home = join(root, 'home');
const repo = join(root, 'repo');
for (const d of [home, repo]) mkdirSync(d);
process.env.CARETAKER_HOME = home;

import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { __resetFetch, __setFetch } from '../../harness/loop.js';
import { tools as registry } from '../../harness/tools/instance.js';
import { readSession, setSessionArchived } from '../../session/store.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import { listChats } from './chat_list.js';
import { removeChat } from './chat_retention.js';
import { closeWorktree, registerChatWorktrees, removeLostWorktrees } from './chat_worktree.js';
import { WebSessionController } from './server.js';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
git(repo, 'init', '-b', 'main');
mkdirSync(join(repo, 'app'));
writeFileSync(join(repo, 'app', 'a.txt'), 'one');
git(repo, 'add', '-A');
git(repo, 'commit', '-m', 'first');

const posix = { skip: process.platform === 'win32' ? 'the commands are for sh' : false };
const provider = { name: 'p', endpoint: 'http://x/v1' };
const agent: AgentConfig = { id: 'a', name: 'A', systemPrompt: '', provider: 'p', model: 'm', workingDir: repo, allowedTools: ['bash', 'set_workspace', 'mcp__worktree__*'], maxTurns: 9 };
const project = { id: 'web', name: 'Web', workingDir: repo } as ProjectConfig;
const worktrees = () => (existsSync(join(home, 'worktrees')) ? readdirSync(join(home, 'worktrees')) : []);
const branches = () => git(repo, 'branch', '--format', '%(refname:short)').split('\n').filter((b) => b.startsWith('caretaker/'));

const save = (projects: ProjectConfig[]) => {
  writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [provider], projects }));
  writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));
};

interface Turn {
  errors: string[];
  results: string[];
  steps: (string | null)[];
  system: string;
  offered: string[];
  sessionId?: string;
}
/** A turn in which the model runs `command`, when there is one. */
function chat(workingDir: string, sessionId?: string) {
  const controller = new WebSessionController({
    agent,
    provider,
    tools: registry.list().filter((t) => ['bash', 'set_workspace', 'read_file'].includes(t.name)),
    workingDir,
    sessionId,
  });
  /** `command` is for the shell, or the name of a tool to call first and then a command. */
  const turn = async (command?: string | [string, string], worktree = true, onStep?: (step: string | null) => void): Promise<Turn> => {
    const out: Turn = { errors: [], results: [], steps: [], system: '', offered: [], sessionId };
    const calls = (Array.isArray(command) ? [[command[0], {}], ['bash', { command: command[1] }]] : command ? [['bash', { command }]] : []) as [string, object][];
    __setFetch(async (_url, init) => {
      const body = JSON.parse(String(init.body));
      out.system = body.messages[0].content;
      out.offered = body.tools?.map((t: { function: { name: string } }) => t.function.name) ?? [];
      const call = calls.shift();
      const delta = call
        ? { tool_calls: [{ index: 0, id: `c${calls.length}`, function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
        : { content: 'done' };
      return new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: 'tool_calls' in delta ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
    });
    await controller.start('Fix the login', {
      onSessionCreated: (id: string) => (out.sessionId = id),
      onPreparing: (step: string | null) => {
        out.steps.push(step);
        onStep?.(step);
      },
      onChunk: () => {},
      onThinking: () => {},
      onToolCall: () => {},
      onToolResult: (_id: string, content: string) => out.results.push(content),
      askConfirm: async () => 'once',
      onError: (m: string) => out.errors.push(m),
      onDone: () => {},
    } as never, undefined, undefined, undefined, undefined, undefined, undefined, worktree);
    return out;
  };
  return { controller, turn };
}

beforeEach(() => save([project]));
after(() => {
  __resetFetch();
  rmSync(root, { recursive: true, force: true });
});

test('a conversation works in a worktree of its own, and leaves it with its work on the branch', posix, async () => {
  const log = join(root, 'log');
  save([{ ...project, bootstrapCommands: ['echo ready > ready.txt'], teardownCommands: [`pwd >> ${log}`, 'exit 3'] }]);
  writeFileSync(join(repo, 'mine.txt'), 'not committed');
  const first = await chat(repo).turn('pwd; echo new > new.txt; ls');
  const id = first.sessionId!;
  const { meta } = await readSession('a', id);
  const { path, branch } = meta.worktree!;
  assert.deepEqual(first.errors, []);
  assert.deepEqual(first.steps, ['', 'echo ready > ready.txt', null]);
  assert.match(branch, /^caretaker\/chat-[0-9a-f]{8}-fix-the-login$/);
  assert.deepEqual([meta.workingDir, meta.projectId, meta.worktree!.from], [path, 'web', repo]);
  assert.equal(git(path, 'symbolic-ref', '--short', 'HEAD'), branch);
  // The user's folder is as it was, and what is not committed stays there.
  assert.match(first.results[0]!, new RegExp(path));
  assert.doesNotMatch(first.results[0]!, /mine\.txt/);
  assert.equal(existsSync(join(repo, 'new.txt')), false);
  assert.match(first.system, new RegExp(`worktree of this conversation, on the branch ${branch}`));
  // Its own folder is the user's checkout: out of reach, and so is the way back.
  assert.doesNotMatch(first.system, /agent_dir/);
  assert.ok(!first.offered.includes('set_workspace') && first.offered.includes('bash'));

  const { sessions, folders } = await listChats([agent], [project]);
  const listed = sessions.find((s) => s.id === id)!;
  assert.deepEqual([listed.dir, listed.folder, listed.worktree], [repo, 'project:web', { branch, dir: path }]);
  assert.equal(folders.length, 1);

  const closed = await closeWorktree('a', id);
  assert.equal(closed!.branch, branch);
  assert.match(closed!.notes.join(), /^exit 3 — exit 3/);
  assert.equal(readFileSync(log, 'utf8').trim(), path);
  assert.equal(existsSync(path), false);
  assert.equal(git(repo, 'show', `${branch}:new.txt`), 'new');
  const after = (await readSession('a', id)).meta;
  assert.deepEqual([after.workingDir, after.worktree, after.closedBranch], [repo, undefined, branch]);
  assert.equal(await closeWorktree('a', id), null);

  const next = await chat('', id).turn('pwd', false);
  assert.match(next.results[0]!, new RegExp(`${repo}\n`));
  assert.match(next.system, new RegExp(`that work is on the branch ${branch}`));
  assert.ok(next.offered.includes('set_workspace'));
  rmSync(join(repo, 'mine.txt'));
});

test('a folder inside the repository stays the folder, in the worktree', posix, async () => {
  const { results, sessionId } = await chat(join(repo, 'app')).turn('ls');
  assert.match(results[0]!, /a\.txt/);
  const { meta } = await readSession('a', sessionId!);
  assert.equal(meta.workingDir, join(meta.worktree!.path, 'app'));
  await removeChat('a', sessionId!);
});

test('when the bootstrap fails nothing is left, nothing was sent, and the next message tries again', posix, async () => {
  const before = branches();
  const down = join(root, 'down');
  save([{ ...project, bootstrapCommands: ['echo broken; exit 1'], teardownCommands: [`echo down >> ${down}`] }]);
  const { turn } = chat(repo);
  const failed = await turn('ls');
  assert.match(failed.errors[0]!, /bootstrap failed.*broken/s);
  assert.deepEqual([failed.sessionId, failed.results, worktrees(), branches()], [undefined, [], [], before]);
  assert.equal(readFileSync(down, 'utf8'), 'down\n');

  save([project]);
  const again = await turn('ls');
  assert.deepEqual([again.errors, worktrees().length], [[], 1]);
  await removeChat('a', again.sessionId!);
});

test('Stop ends the bootstrap and leaves nothing', posix, async () => {
  const before = branches();
  save([{ ...project, bootstrapCommands: ['sleep 60'] }]);
  const { controller, turn } = chat(repo);
  const started = Date.now();
  const stopped = await turn('ls', true, (step) => step === 'sleep 60' && setTimeout(() => controller.abort(), 50));
  assert.ok(Date.now() - started < 20_000);
  assert.deepEqual([stopped.errors, stopped.sessionId, worktrees(), branches()], [[], undefined, [], before]);
});

test('a folder that is in no repository, or in no commit, is refused', posix, async () => {
  const plain = join(root, 'plain');
  mkdirSync(plain);
  assert.match((await chat(plain).turn('ls')).errors[0]!, /not in a git repository/);
  git(plain, 'init');
  assert.match((await chat(plain).turn('ls')).errors[0]!, /not in any commit/);
  const loose = join(repo, 'loose');
  mkdirSync(loose);
  assert.match((await chat(loose).turn('ls')).errors[0]!, /not in any commit/);
  assert.deepEqual(worktrees(), []);
  rmSync(loose, { recursive: true });
});

test('deleting a conversation closes its worktree too; one removed by hand is no obstacle', posix, async () => {
  const one = await chat(repo).turn('echo kept > kept.txt');
  const { branch } = (await readSession('a', one.sessionId!)).meta.worktree!;
  await removeChat('a', one.sessionId!);
  assert.equal(git(repo, 'show', `${branch}:kept.txt`), 'kept');
  const two = await chat(repo).turn();
  rmSync(join(home, 'worktrees'), { recursive: true });
  assert.equal((await closeWorktree('a', two.sessionId!))!.notes.length, 0);
  await setSessionArchived({ agentId: 'a', id: two.sessionId! }, true);
});

test('commits the agent made on no branch get one, or they would go with the worktree', posix, async () => {
  const { sessionId } = await chat(repo).turn('git checkout -q --detach; echo d > d.txt');
  const { branch } = (await closeWorktree('a', sessionId!))!;
  assert.match(branch, /^caretaker\/chat-[0-9a-f]{8}-fix-the-login-[0-9a-f]+$/);
  assert.equal(git(repo, 'show', `${branch}:d.txt`), 'd');
});

test('a worktree no conversation has is removed at the start, with what is in it on its branch', posix, async () => {
  const kept = await chat(repo).turn();
  const id = '11111111-2222-3333-4444-555555555555';
  git(repo, 'worktree', 'add', '-b', 'caretaker/chat-lost', join(home, 'worktrees', `chat-${id}`));
  writeFileSync(join(home, 'worktrees', `chat-${id}`, 'lost.txt'), 'x');
  git(repo, 'worktree', 'add', '-b', 'caretaker/task-chat-1', join(home, 'worktrees', 'chat-1'));
  await removeLostWorktrees();
  assert.deepEqual(worktrees().sort(), [`chat-${kept.sessionId}`, 'chat-1'].sort());
  assert.equal(git(repo, 'show', 'caretaker/chat-lost:lost.txt'), 'x');
});

test('the view reads what is checked out, and closes', posix, async () => {
  const app = new Hono();
  registerChatWorktrees(app);
  const head = async (dir: string, more = '') => (await (await app.request(`/api/git/head?dir=${encodeURIComponent(dir)}${more}`)).json()).head;
  assert.deepEqual(await head(join(root, 'nowhere')), null);
  assert.equal((await head(join(repo, 'app'))).branch, 'main');
  writeFileSync(join(repo, 'b.txt'), '');
  assert.equal((await head(repo, '&changes=1')).changes, 1);
  git(repo, 'checkout', '-q', '--detach');
  assert.deepEqual(Object.keys(await head(repo)), ['commit']);
  git(repo, 'checkout', '-q', 'main');

  const { sessionId } = await chat(repo).turn();
  const close = () => app.request(`/api/chats/a/${sessionId}/worktree/close`, { method: 'POST' });
  assert.equal((await close()).status, 200);
  const again = await close();
  assert.deepEqual([again.status, (await again.json()).code], [404, 'error.worktreeNone']);
});

const metaOf = async (id: string) => (await readSession('a', id)).meta;
const url = (id: string, what: string) => `/api/chats/a/${id}/worktree/${what}`;

test('a conversation that has begun moves into a worktree, back to its folder and into it again', posix, async () => {
  save([{ ...project, bootstrapCommands: ['echo ready > ready.txt'] }]);
  const app = new Hono();
  registerChatWorktrees(app);
  const { turn, sessionId } = await (async () => {
    const c = chat(repo);
    return { turn: c.turn, sessionId: (await c.turn('pwd', false)).sessionId! };
  })();
  assert.equal((await metaOf(sessionId)).worktree, undefined);

  const moved = await turn('pwd; ls; echo one > one.txt');
  const { worktree, workingDir, projectId } = await metaOf(sessionId);
  assert.deepEqual([moved.errors, moved.steps, workingDir, projectId], [[], ['', 'echo ready > ready.txt', null], worktree!.path, 'web']);
  assert.match(moved.results[0]!, new RegExp(`${worktree!.path}[^]*ready\\.txt`));
  assert.match(moved.system, new RegExp(`on the branch ${worktree!.branch}`));

  assert.deepEqual(await (await app.request(url(sessionId, 'leave'), { method: 'POST' })).json(), { dir: repo });
  const back = await turn('pwd', false);
  assert.match(back.results[0]!, new RegExp(`${repo}\n`));
  assert.match(back.system, new RegExp(`is there, in ${worktree!.path}`));
  assert.ok(!back.offered.includes('set_workspace'));
  assert.deepEqual((await metaOf(sessionId)).leftWorktree, { ...worktree, workingDir });
  const listed = (await listChats([agent], [project])).sessions.find((s) => s.id === sessionId)!;
  assert.deepEqual([listed.worktree, listed.leftWorktree], [undefined, { branch: worktree!.branch }]);

  assert.equal((await app.request(url(sessionId, 'enter'), { method: 'POST' })).status, 200);
  const again = await turn('cat one.txt', false);
  assert.match(again.results[0]!, /one/);
  assert.deepEqual([again.steps, (await metaOf(sessionId)).leftWorktree], [[], undefined]);

  // Closed from its folder too, and the next one leaves that work alone.
  await app.request(url(sessionId, 'leave'), { method: 'POST' });
  assert.equal((await app.request(url(sessionId, 'close'), { method: 'POST' })).status, 200);
  const closed = await metaOf(sessionId);
  assert.deepEqual([closed.workingDir, closed.leftWorktree, closed.closedBranch, existsSync(worktree!.path)], [repo, undefined, worktree!.branch, false]);
  assert.equal((await app.request(url(sessionId, 'enter'), { method: 'POST' })).status, 404);
  const second = await turn('ls');
  assert.doesNotMatch(second.results[0]!, /one\.txt/);
  assert.equal((await metaOf(sessionId)).worktree!.branch, `${worktree!.branch}-2`);
  assert.equal(git(repo, 'show', `${worktree!.branch}:one.txt`), 'one');
  await removeChat('a', sessionId);
});

test('the agent goes there by itself, and what it runs next is already there', posix, async () => {
  const { turn } = chat(repo);
  const entered = await turn(['mcp__worktree__worktree_enter', 'pwd'], false);
  const { worktree } = await metaOf(entered.sessionId!);
  assert.match(entered.results[0]!, new RegExp(`now work in ${worktree!.path}, on the branch ${worktree!.branch}`));
  assert.match(entered.results[1]!, new RegExp(`${worktree!.path}\n`));
  const left = await turn(['mcp__worktree__worktree_leave', 'pwd'], false);
  assert.match(left.results[1]!, new RegExp(`${repo}\n`));

  // Removed by hand meanwhile: another one is made.
  rmSync(worktree!.path, { recursive: true });
  const other = await turn(['mcp__worktree__worktree_enter', 'pwd'], false);
  assert.match(other.results[1]!, new RegExp(`${worktree!.path}\n`));
  await removeChat('a', entered.sessionId!);
});

test('a bootstrap that fails leaves the conversation in its folder, and tells the agent', posix, async () => {
  const before = [worktrees(), branches()];
  save([{ ...project, bootstrapCommands: ['echo broken; exit 1'] }]);
  const { turn } = chat(repo);
  const out = await turn(['mcp__worktree__worktree_enter', 'pwd'], false);
  assert.match(out.results[0]!, /^Error: the project's bootstrap failed.*still in the folder.*broken/s);
  assert.match(out.results[1]!, new RegExp(`${repo}\n`));
  assert.deepEqual([(await metaOf(out.sessionId!)).worktree, [worktrees(), branches()]], [undefined, before]);
  await removeChat('a', out.sessionId!);
});
