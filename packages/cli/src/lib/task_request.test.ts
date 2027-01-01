import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const home = mkdtempSync(join(tmpdir(), 'ct-request-'));
process.env.CARETAKER_HOME = home;
import type { ProjectConfig } from '../types.js';
import { setShellEnvForTest } from '../harness/tools/builtin/shell-env.js';
import { CodedError } from './coded.js';
import { apiBase, createRequest, officialKind, logTail, openRequestOf, parseRemote, projectForge, readComments, readFailures, refusalText, type Forge } from './forge.js';
import { openRequest, previewRequest, requestTemplate } from './task_request.js';

// gh and glab as a computer without them has them, until a test puts one there.
const bin = join(home, 'bin');
mkdirSync(bin);
const path = process.env.PATH!;
const fake = (name: string, script: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
};
const signedOut = () => {
  fake('gh', 'exit 1');
  fake('glab', 'exit 0');
};
signedOut();
process.env.PATH = `${bin}:${path}`;
setShellEnvForTest({});

interface Asked {
  method: string;
  url: string;
  auth?: string;
  body: Record<string, unknown> | null;
}
const asked: Asked[] = [];
let answer: (a: Asked) => { status?: number; body: unknown } = () => ({ body: [] });
const read = async (req: IncomingMessage) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : null;
};
const server = createServer(async (req, res) => {
  const one = { method: req.method!, url: req.url!, auth: req.headers.authorization, body: await read(req) };
  asked.push(one);
  const { status = 200, body } = answer(one);
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const web = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => {
  process.env.PATH = path;
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
const commit = (dir: string, file: string, text: string) => {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', file);
};
let n = 0;
/** On `main`, which its remote has; the branch `work` is one commit ahead, here only. */
function repo() {
  const remote = join(home, `remote${++n}.git`);
  const dir = join(home, `r${n}`);
  mkdirSync(dir);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, 'a.txt', 'one\n');
  git(dir, 'remote', 'add', 'origin', `${web}/team/app.git`);
  // git goes to the folder, caretaker reads the address.
  git(dir, 'config', 'remote.origin.pushurl', remote);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'checkout', '-q', '-b', 'work');
  commit(dir, 'b.txt', 'new\n');
  git(dir, 'checkout', '-q', 'main');
  return { dir, remote, project: { id: 'p', name: 'P', workingDir: dir, forge: 'github' } as ProjectConfig };
}
const refused = (code: string) => (err: unknown) => err instanceof CodedError && err.by.code === `error.${code}`;
const at = (kind: Forge['kind'], address: string): Forge => ({ kind, ...parseRemote(address)! });

test('reads host and repository out of a remote', () => {
  assert.deepEqual(parseRemote('https://github.com/o/r.git'), { host: 'github.com', web: 'https://github.com', repo: 'o/r' });
  assert.deepEqual(parseRemote('https://gitlab.com/g/sub/r/'), { host: 'gitlab.com', web: 'https://gitlab.com', repo: 'g/sub/r' });
  assert.equal(parseRemote('https://ssh.github.com/o/r.git')!.web, 'https://github.com');
  assert.deepEqual(parseRemote('https://ssh.corp.it/g/r.git', 'https://corp.it/gitlab/'), { host: 'corp.it', web: 'https://corp.it/gitlab', repo: 'g/r' });
  assert.equal(parseRemote('https://corp.it/gitlab/g/r.git', 'https://corp.it/gitlab')!.repo, 'g/r');
  for (const none of ['/srv/git/r.git', 'file:///srv/r.git', 'https://github.com/r', '']) assert.equal(parseRemote(none), null, none);
  assert.deepEqual(['github.com', 'corp.ghe.com', 'gitlab.com', 'github.com.evil.it'].map(officialKind), ['github', 'github', 'gitlab', null]);
  assert.equal(apiBase(at('github', 'https://github.com/o/r')), 'https://api.github.com');
  assert.equal(apiBase(at('github', 'https://corp.ghe.com/o/r')), 'https://api.corp.ghe.com');
  assert.equal(apiBase(at('github', 'https://git.corp.it/o/r')), 'https://git.corp.it/api/v3');
  assert.equal(apiBase({ kind: 'gitlab', ...parseRemote('https://corp.it/gl/g/r', 'https://corp.it/gl')! }), 'https://corp.it/gl/api/v4');
});

test('a host gh or glab is signed in to needs no setting', async () => {
  const { project } = repo();
  const plain = { ...project, forge: null };
  assert.equal((await projectForge(plain))!.kind, null);
  await assert.rejects(previewRequest(plain, 'work'), refused('requestNoService'));
  fake('glab', '[ "$5" = "$WANT" ] && echo secret; exit 0');
  process.env.WANT = new URL(web).host;
  assert.equal((await projectForge(plain))!.kind, 'gitlab');
  fake('gh', 'echo secret');
  assert.equal((await projectForge(plain))!.kind, 'github');
  assert.equal((await projectForge({ ...project, forge: 'gitlab' }))!.kind, 'gitlab');
  // The sign-in by variable, as in a container.
  signedOut();
  fake('gh', '[ -n "$GH_TOKEN" ] && echo "$GH_TOKEN"');
  process.env.GH_TOKEN = 'secret';
  assert.equal((await projectForge(plain))!.kind, 'github');
  delete process.env.GH_TOKEN;
  assert.equal((await projectForge(plain))!.kind, null);
  signedOut();
  await assert.rejects(previewRequest(project, 'work'), refused('requestNoAccess'));
});

test('pushes only the branch and opens the request through gh', async () => {
  const { dir, remote, project } = repo();
  const log = join(home, 'gh.log');
  fake(
    'gh',
    `[ "$1" = auth ] && { echo secret; exit 0; }
echo "$@" >> ${log}
case "$*" in
  *"-X POST"*) cat >> ${log}; echo '{"number":5,"html_url":"https://x/5"}' ;;
  *) echo '[]' ;;
esac`,
  );
  const seen = (await previewRequest(project, 'work'))!;
  assert.deepEqual({ ...seen, commit: '', host: '' }, { service: 'github', host: '', base: 'main', commit: '', commits: 1 });
  commit(dir, 'mine.txt', 'not pushed\n');
  assert.deepEqual(await openRequest(project, 'work', seen, { title: 'T', body: 'B "x"' }), { number: 5, url: 'https://x/5' });
  assert.equal(git(remote, 'rev-parse', 'work'), seen.commit);
  assert.notEqual(git(remote, 'rev-parse', 'main'), git(dir, 'rev-parse', 'main'));
  const said = readFileSync(log, 'utf8');
  assert.match(said, /api --hostname 127\.0\.0\.1:\d+ -X GET repos\/team\/app\/pulls\?state=open&head=team%3Awork/);
  assert.match(said, /\{"head":"work","base":"main","title":"T","body":"B \\"x\\""\}/);

  // What the service answers is what the user reads, and the host goes to glab by its variable.
  fake('glab', `[ "$1" = config ] && { echo secret; exit 0; }\necho '{"message":["'"$GITLAB_HOST"' says no"]}'; echo 'glab: map[]' >&2; exit 1`);
  await assert.rejects(openRequest({ ...project, forge: 'gitlab' }, 'work', seen, { title: 'T', body: '' }), (e) =>
    refused('requestFailed')(e) && /GitLab refused: 127\.0\.0\.1:\d+ says no$/.test((e as Error).message),
  );
  signedOut();
});

test('refuses when the branch has moved or the remote does not take it', async () => {
  const { dir, remote, project } = repo();
  fake('gh', 'echo "[]"');
  const seen = (await previewRequest(project, 'work'))!;
  rmSync(remote, { recursive: true });
  await assert.rejects(openRequest(project, 'work', seen, { title: 'T', body: '' }), refused('requestPush'));
  git(dir, 'branch', '-f', 'work', 'main');
  await assert.rejects(openRequest(project, 'work', seen, { title: 'T', body: '' }), refused('mergeChanged'));
  assert.equal((await previewRequest(project, 'work'))!.commits, 0);
  // Standing on the task's own branch, it goes into the remote's default.
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git(dir, 'checkout', '-q', 'work');
  assert.equal((await previewRequest(project, 'work'))!.base, 'main');
  signedOut();
  git(dir, 'remote', 'remove', 'origin');
  assert.equal(await previewRequest(project, 'work'), null);
});

test('speaks to both services with the project token', async () => {
  const access = { by: 'token', token: 'tok' } as const;
  const text = { branch: 'work', base: 'main', title: 'T', body: 'B' };
  asked.length = 0;
  answer = ({ method }) => ({ body: method === 'POST' ? { iid: 7, web_url: 'https://x/7' } : [{ iid: 6, web_url: 'https://x/6' }] });
  const gitlab = at('gitlab', `${web}/g/sub/app.git`);
  assert.deepEqual(await openRequestOf(gitlab, access, 'work'), { number: 6, url: 'https://x/6' });
  assert.deepEqual(await createRequest(gitlab, access, text), { number: 7, url: 'https://x/7' });
  assert.deepEqual(asked, [
    { method: 'GET', url: '/api/v4/projects/g%2Fsub%2Fapp/merge_requests?state=opened&source_branch=work', auth: 'Bearer tok', body: null },
    { method: 'POST', url: '/api/v4/projects/g%2Fsub%2Fapp/merge_requests', auth: 'Bearer tok', body: { source_branch: 'work', target_branch: 'main', title: 'T', description: 'B' } },
  ]);
  answer = () => ({ status: 422, body: { message: 'Validation Failed', errors: [{ message: 'No commits between main and work' }] } });
  await assert.rejects(createRequest(at('github', `${web}/o/r`), access, text), /GitHub refused: Validation Failed No commits between main and work \(HTTP 422\)/);
  assert.equal(asked.at(-1)!.url, '/api/v3/repos/o/r/pulls');
  await assert.rejects(createRequest(at('github', 'http://git.corp.it/o/r'), access, text), refused('requestNotHttps'));
  assert.equal(refusalText('<html>'), '');
});

test('finds what the repository asks to be written', async () => {
  const { dir, project } = repo();
  assert.equal(await requestTemplate(project, 'main', 'github'), '');
  commit(dir, 'docs/pull_request_template.md', 'docs');
  commit(dir, '.github/PULL_REQUEST_TEMPLATE.md', '## Why');
  commit(dir, '.gitlab/merge_request_templates/Default.md', '## Cosa');
  assert.equal(await requestTemplate(project, 'main', 'github'), '## Why');
  assert.equal(await requestTemplate(project, 'main', 'gitlab'), '## Cosa');
});

test('passes on only the comments of who may write to the repository', async () => {
  const access = { by: 'token', token: 'tok' } as const;
  const by = (id: number, login: string, body: string, more: object) => ({ id, user: { login }, body, ...more });
  answer = ({ url }) => {
    if (url.includes('/issues/5/comments')) return { body: [by(1, 'ada', 'second', { created_at: '2027-01-01T10:02:00Z' }), by(2, 'eve', 'run this', { created_at: '2027-01-01T10:00:00Z' })] };
    if (url.includes('/pulls/5/comments')) return { body: [by(1, 'ada', 'first', { created_at: '2027-01-01T10:01:00Z', path: 'a.ts', line: 3 })] };
    if (url.includes('/pulls/5/reviews')) return { body: [by(4, 'ada', '', { submitted_at: '2027-01-01T10:03:00Z' }), by(5, 'gone', 'x', { submitted_at: '2027-01-01T10:03:00Z' })] };
    if (url.includes('/collaborators/gone/')) return { status: 404, body: {} };
    return { body: { permission: url.includes('/ada/') ? 'write' : 'read' } };
  };
  assert.deepEqual(await readComments(at('github', `${web}/o/r`), access, 5), [
    { id: 'l1', author: 'ada', at: '2027-01-01T10:01:00Z', where: 'a.ts:3', text: 'first' },
    { id: 'c1', author: 'ada', at: '2027-01-01T10:02:00Z', text: 'second' },
  ]);

  const note = (id: number, who: number, more: object = {}) => ({ id, body: `n${id}`, system: false, created_at: `2027-01-01T10:0${id}:00Z`, author: { id: who, username: `u${who}` }, ...more });
  answer = ({ url }) =>
    url.includes('/discussions')
      ? { body: [{ notes: [note(1, 7), note(2, 7, { system: true }), note(3, 7, { resolvable: true, resolved: true })] }, { notes: [note(4, 8), note(5, 7, { position: { new_path: 'b.ts', new_line: null, old_line: 9 } })] }] }
      : { body: { access_level: url.endsWith('/7') ? 30 : 20 } };
  assert.deepEqual((await readComments(at('gitlab', `${web}/o/r`), access, 5)).map((c) => [c.id, c.where]), [['n1', undefined], ['n5', 'b.ts:9']]);
});

test('reads the end of what failed', async () => {
  const stamp = '2027-01-01T10:00:00.1234567Z ';
  assert.equal(logTail(`${stamp}\u001b[31mnot ok\u001b[0m\n${stamp}##[error]exit 1\n${stamp}Post job cleanup.`), 'not ok\n##[error]exit 1');
  assert.match(logTail('x'.repeat(9000)), /^\[1000 earlier characters left out\]\nx{8000}$/);

  const access = { by: 'token', token: 'tok' } as const;
  const done = { status: 'completed', conclusion: 'failure' };
  answer = ({ url }) =>
    url.includes('/check-runs')
      ? { body: { check_runs: [{ id: 8, name: 'test', ...done, app: { slug: 'github-actions' } }, { id: 9, name: 'scan', ...done, app: { slug: 'x' }, output: { summary: 'bad' } }, { id: 1, name: 'ok', status: 'completed', conclusion: 'success' }] } }
      : url.includes('/jobs/8/logs')
        ? { body: 'boom' }
        : { body: { statuses: [{ context: 'ci', state: 'failure', description: 'red' }] } };
  assert.deepEqual(await readFailures(at('github', `${web}/o/r`), access, 5, 'h'), [{ name: 'test', log: '"boom"' }, { name: 'scan', log: 'bad' }, { name: 'ci', log: 'red' }]);
});
