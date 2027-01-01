import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ct-chatmerge-')));
const home = join(root, 'home');
mkdirSync(home);
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { setShellEnvForTest } from '../../harness/tools/builtin/shell-env.js';
import { appendMessage, createSession, readSession, enterSessionWorktree } from '../../session/store.js';
import type { ProjectConfig } from '../../types.js';
import { closeWorktree, openWorktree } from './chat_worktree.js';
import { registerChatMerge } from './chat_merge.js';

const agent = { id: 'a', name: 'A', systemPrompt: '', provider: 'p', model: 'm', allowedTools: [], maxTurns: 9 } as never;
writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));
const save = (projects: ProjectConfig[]) => writeFileSync(join(home, 'caretaker.json'), JSON.stringify({ port: 1, providers: [], projects }));

// gh as one signed in; what it opened is in `pulls`.
const pulls = join(root, 'pulls');
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(pulls, '[]');
writeFileSync(
  join(bin, 'gh'),
  `#!/bin/sh
case "$*" in
  auth*) echo secret ;;
  *POST*) cat > /dev/null; echo '[{"number":7,"html_url":"https://github.com/team/app/pull/7"}]' > ${pulls}; echo '{"number":7,"html_url":"https://github.com/team/app/pull/7"}' ;;
  *pulls\\?*) cat ${pulls} ;;
  *) echo '{}' ;;
esac
`,
);
chmodSync(join(bin, 'gh'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
setShellEnvForTest({});
after(() => rmSync(root, { recursive: true, force: true }));

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
let n = 0;
/** A conversation in a worktree of a new repository. */
async function chat() {
  const repo = join(root, `repo${++n}`);
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  const meta = await createSession({ agentId: 'a', title: 'Fix the login', workingDir: repo });
  const opened = await openWorktree({ agent, sessionId: meta.id, title: meta.title, from: repo });
  await enterSessionWorktree(meta, opened);
  return { repo, id: meta.id, meta, ...opened.worktree };
}
const app = new Hono();
registerChatMerge(app);
const ask = async (id: string, what: string, body?: object): Promise<{ status: number; body: any }> => {
  const res = await app.request(`/api/chats/a/${id}/${what}`, body && { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('merges the branch, with what was not committed, and again after more work', async () => {
  save([]);
  const { repo, id, path } = await chat();
  assert.deepEqual([(await ask(id, 'merge')).body.commits, (await ask(id, 'merge')).body.changes], [0, 0]);
  writeFileSync(join(path, 'b.txt'), 'new\n');
  const seen = (await ask(id, 'merge')).body;
  assert.deepEqual([seen.into, seen.commits, seen.changes], ['main', 0, 1]);
  // More than what the user saw is not merged.
  writeFileSync(join(path, 'c.txt'), 'new\n');
  const changed = await ask(id, 'merge', seen);
  assert.deepEqual([changed.status, changed.body.code], [409, 'error.mergeChanged']);
  assert.equal(existsSync(join(repo, 'b.txt')), false);

  assert.equal((await ask(id, 'merge', (await ask(id, 'merge')).body)).status, 200);
  assert.ok(existsSync(join(repo, 'b.txt')) && existsSync(join(repo, 'c.txt')));
  assert.deepEqual([(await ask(id, 'merge')).body.commits, (await ask(id, 'merge')).body.changes], [0, 0]);

  // The worktree closed, its branch can still be merged.
  writeFileSync(join(path, 'd.txt'), 'new\n');
  await closeWorktree('a', id);
  const closed = (await ask(id, 'merge')).body;
  assert.deepEqual([closed.commits, closed.changes], [1, 0]);
  assert.equal((await ask(id, 'merge', closed)).status, 200);
  assert.ok(existsSync(join(repo, 'd.txt')));
  git(repo, 'branch', '-D', (await readSession('a', id)).meta.closedBranch!);
  assert.equal((await ask(id, 'merge')).body, null);
  assert.deepEqual((await ask(id, 'request')).body, { preview: null });
});

test('a worktree on no branch, and a conflict, are refused with everything as it was', async () => {
  save([]);
  const { repo, id, path, branch } = await chat();
  git(path, 'checkout', '-q', '--detach');
  assert.equal((await ask(id, 'merge')).body.code, 'error.mergeWorktreeNoBranch');
  git(path, 'checkout', '-q', branch);
  writeFileSync(join(path, 'a.txt'), 'theirs\n');
  writeFileSync(join(repo, 'a.txt'), 'mine\n');
  git(repo, 'commit', '-qam', 'mine');
  const before = git(repo, 'rev-parse', 'HEAD');
  assert.equal((await ask(id, 'merge', (await ask(id, 'merge')).body)).body.code, 'error.mergeConflicts');
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before);
  assert.equal((await ask(id, 'merge', {})).status, 400);
});

test('opens a pull request for the branch, then gives it the new commits', { skip: process.platform === 'win32' ? 'the stand-in for gh is a shell script' : false }, async () => {
  const { repo, id, meta, path, branch } = await chat();
  save([{ id: 'p', name: 'P', workingDir: repo, forge: 'github', repositoryUrl: '', repositoryToken: '' } as ProjectConfig]);
  assert.deepEqual((await ask(id, 'request')).body, { preview: null }, 'no remote');
  const remote = `${repo}.git`;
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git(repo, 'remote', 'add', 'origin', 'https://github.com/team/app.git');
  git(repo, 'config', 'remote.origin.pushurl', remote);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  writeFileSync(join(path, 'b.txt'), 'new\n');
  await appendMessage(meta, { v: 1, type: 'message', id: 'm', role: 'assistant', content: 'I fixed the login.', createdAt: new Date().toISOString() });
  const { preview } = (await ask(id, 'request')).body;
  assert.deepEqual([preview.base, preview.title, preview.body, preview.changes], ['main', 'Fix the login', 'I fixed the login.', 1]);
  const opened = await ask(id, 'request', { ...preview, title: 'Login' });
  assert.deepEqual([opened.status, opened.body.number, opened.body.branch], [200, 7, branch]);
  assert.equal(git(remote, 'rev-parse', branch), git(path, 'rev-parse', 'HEAD'));
  assert.equal((await readSession('a', id)).meta.request?.url, 'https://github.com/team/app/pull/7');

  writeFileSync(join(path, 'c.txt'), 'new\n');
  git(path, 'add', '-A');
  git(path, 'commit', '-q', '-m', 'Add c');
  const next = (await ask(id, 'request')).body;
  assert.equal(next.request.number, 7);
  assert.equal(next.preview.body, '- Add c');
  assert.equal((await ask(id, 'request', next.preview)).status, 200);
  assert.equal(git(remote, 'rev-parse', branch), git(path, 'rev-parse', 'HEAD'));
});
