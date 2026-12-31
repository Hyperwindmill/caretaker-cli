import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, appendFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const home = mkdtempSync(path.join(tmpdir(), 'ct-chatlist-'));
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import { __resetFetch, __setFetch } from '../../harness/loop.js';
import { __forTesting, createSession, readSession, updateSessionWorkspace } from '../../session/store.js';
import { listChats } from './chat_list.js';
import { WebSessionController, type ChatCallbacks } from './server.js';

after(() => {
  __resetFetch();
  rmSync(home, { recursive: true, force: true });
});

const dir = (...parts: string[]) => {
  const full = path.join(home, 'code', ...parts);
  mkdirSync(full, { recursive: true });
  return full;
};
const shop = dir('shop');
const oldHome = dir('old-home');
const agent = (id: string, workingDir?: string): AgentConfig => ({
  id,
  name: id,
  systemPrompt: '',
  provider: 'p',
  model: 'm',
  allowedTools: [],
  maxTurns: 3,
  workingDir,
});
const projects = [{ id: 'shop', name: 'Shop', workingDir: shop }] as ProjectConfig[];

test('older conversations stay where they were when their agent gets another folder', async () => {
  writeFileSync(path.join(home, 'agents.json'), JSON.stringify([agent('dev', oldHome), agent('bare')]));
  await createSession({ agentId: 'dev', id: 'plain', title: 'plain' });
  await createSession({ agentId: 'bare', id: 'none', title: 'none' });
  // As `set_workspace` used to move one: a second meta line, which no list read.
  const meta = await createSession({ agentId: 'dev', id: 'moved', title: 'moved' });
  const file = __forTesting.sessionPath('dev', 'moved');
  appendFileSync(file, `${JSON.stringify({ ...meta, workingDir: shop, projectId: 'shop' })}\n`);
  const long = new Date(2026, 0, 1);
  utimesSync(file, long, long);

  const agents = [agent('dev', dir('new-home')), agent('bare', dir('new-home'))];
  await listChats([agent('dev', oldHome), agent('bare')], projects);
  const { sessions } = await listChats(agents, projects);
  const where = Object.fromEntries(sessions.map((s) => [s.id, s.folder]));
  assert.deepEqual(where, { plain: oldHome, none: '', moved: 'project:shop' });
  assert.equal(statSync(file).mtime.getTime(), long.getTime());
});

test('a conversation is listed under the project that contains it, then under its own directory', async () => {
  const agents = [agent('g1'), agent('g2')];
  const gone = path.join(home, 'code', 'gone');
  await createSession({ agentId: 'g1', id: 'sub', title: 'sub', workingDir: dir('shop', 'web') });
  await createSession({ agentId: 'g2', id: 'n1', title: 'n1', workingDir: dir('a', 'notes') });
  await createSession({ agentId: 'g1', id: 'n2', title: 'n2', workingDir: `${dir('b', 'notes')}/` });
  await createSession({ agentId: 'g1', id: 'gone', title: 'gone', workingDir: gone });
  const { sessions, folders } = await listChats(agents, projects);
  assert.equal(sessions.find((s) => s.id === 'sub')?.folder, 'project:shop');
  assert.equal(sessions.find((s) => s.id === 'sub')?.dir, dir('shop', 'web'));
  assert.equal(sessions.find((s) => s.id === 'n1')?.agentId, 'g2');
  const byKey = Object.fromEntries(folders.map((f) => [f.key, f]));
  assert.deepEqual(byKey['project:shop'], { key: 'project:shop', name: 'Shop', path: shop, project: true });
  assert.equal(byKey[dir('a', 'notes')]?.name, path.join('a', 'notes'));
  assert.equal(byKey[dir('b', 'notes')]?.name, path.join('b', 'notes'));
  assert.equal(byKey[gone]?.missing, true);

  await updateSessionWorkspace({ agentId: 'g2', id: 'n1' }, { workingDir: shop, projectId: 'shop' });
  assert.equal((await listChats(agents, projects)).sessions.find((s) => s.id === 'n1')?.folder, 'project:shop');
});

test('a new conversation keeps its folder, and does not run when it is gone', async () => {
  const bodies: string[] = [];
  __setFetch(async (_url, init) => {
    bodies.push(String(init.body));
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  const errors: unknown[] = [];
  let id = '';
  const cb = {
    onChunk() {},
    onThinking() {},
    onToolCall() {},
    onToolResult() {},
    askConfirm: async () => 'reject',
    onDone() {},
    onError: (message: string, by?: { code: string }) => errors.push([message, by?.code]),
    onSessionCreated: (created: string) => (id = created),
  } as unknown as ChatCallbacks;
  const provider = { name: 'p', endpoint: 'http://x/v1' };
  const work = dir('work');
  await new WebSessionController({ agent: agent('dev', oldHome), provider, tools: Promise.resolve([]), workingDir: work }).start('hi', cb);
  assert.deepEqual(errors, []);
  assert.equal((await readSession('dev', id)).meta.workingDir, work);
  assert.ok(bodies[0].includes(`working_dir: ${work}`));

  const again = () =>
    new WebSessionController({ agent: agent('dev', dir('third')), provider, tools: [], workingDir: '', sessionId: id }).start('and?', cb);
  await again();
  assert.ok(bodies[1].includes(`working_dir: ${work}`));

  rmSync(work, { recursive: true });
  await again();
  assert.equal(bodies.length, 2);
  assert.deepEqual(errors, [[`The folder of this conversation no longer exists: ${work}`, 'error.chatFolderGone']]);
  assert.equal((await readSession('dev', id)).messages.length, 4);
});
