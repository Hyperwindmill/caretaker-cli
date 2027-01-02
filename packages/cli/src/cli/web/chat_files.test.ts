import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ct-chatfiles-')));
const home = join(root, 'home');
mkdirSync(home);
process.env.CARETAKER_HOME = home;

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { createSession, updateSessionWorkspace } from '../../session/store.js';
import { addNote, openFileNote, editedNote, registerChatFiles } from './chat_files.js';

const agent = { id: 'a', name: 'A', systemPrompt: '', provider: 'p', model: 'm', allowedTools: [], maxTurns: 9 } as never;
writeFileSync(join(home, 'agents.json'), JSON.stringify([agent]));
after(() => rmSync(root, { recursive: true, force: true }));

const app = new Hono();
registerChatFiles(app);

let n = 0;
async function chat({ repo = false, folder = true } = {}) {
  const dir = join(root, `dir${++n}`);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.ts'), 'one\r\ntwo\n');
  if (repo) execFileSync('git', ['init', '-q'], { cwd: dir });
  const meta = await createSession({ agentId: 'a', title: 't', workingDir: folder ? dir : '' });
  const url = (name: string, query: Record<string, string> = {}) => `/api/files/a/${meta.id}/${name}?${new URLSearchParams({ dir, ...query })}`;
  const get = async (name: string, query?: Record<string, string>) => {
    const res = await app.request(url(name, query));
    return { status: res.status, body: (await res.json()) as any };
  };
  const send = async (method: string, name: string, body: object) => {
    const res = await app.request(url(name), { method, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { dir, id: meta.id, get, send, url };
}

test('a folder is listed with its folders first, without .git and with what git ignores marked', async () => {
  const c = await chat({ repo: true });
  writeFileSync(join(c.dir, '.gitignore'), 'out\nà.log\n');
  mkdirSync(join(c.dir, 'out'));
  writeFileSync(join(c.dir, 'à.log'), '');
  const { body } = await c.get('list');
  assert.deepEqual(body.entries, [
    { name: 'out', dir: true, ignored: true },
    { name: 'src', dir: true },
    { name: '.gitignore' },
    { name: 'à.log', ignored: true },
  ]);
  assert.deepEqual((await c.get('names')).body.names.sort(), ['.gitignore', 'src/a.ts']);
});

test('outside a repository the names leave out the installed packages', async () => {
  const c = await chat();
  mkdirSync(join(c.dir, 'node_modules'));
  writeFileSync(join(c.dir, 'node_modules', 'x.js'), '');
  assert.deepEqual((await c.get('names')).body.names, ['src/a.ts']);
});

test('a file is opened and saved exactly as it is', async () => {
  const c = await chat();
  const { body } = await c.get('open', { path: 'src/a.ts' });
  assert.equal(body.content, 'one\r\ntwo\n');
  const saved = await c.send('PUT', 'save', { path: 'src/a.ts', content: '\ufeffnew\r\n', version: body.version });
  assert.equal(saved.status, 200);
  assert.equal(readFileSync(join(c.dir, 'src', 'a.ts'), 'utf8'), '\ufeffnew\r\n');
  const again = await c.get('open', { path: 'src/a.ts' });
  assert.deepEqual(again.body, { version: saved.body.version, content: '\ufeffnew\r\n' });
});

test('a file changed by someone else is not written over, unless asked', async () => {
  const c = await chat();
  const file = join(c.dir, 'src', 'a.ts');
  const { version } = (await c.get('open', { path: 'src/a.ts' })).body;
  writeFileSync(file, 'by the agent');
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const refused = await c.send('PUT', 'save', { path: 'src/a.ts', content: 'mine', version });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'error.fileChanged');
  assert.equal(readFileSync(file, 'utf8'), 'by the agent');
  assert.equal((await c.send('PUT', 'save', { path: 'src/a.ts', content: 'mine', version: null })).status, 200);
  assert.equal(readFileSync(file, 'utf8'), 'mine');
});

test('the agent is told once which files were saved by hand', async () => {
  const c = await chat();
  const { version } = (await c.get('open', { path: 'src/a.ts' })).body;
  assert.equal(editedNote(c.id), '');
  await c.send('PUT', 'save', { path: 'src/a.ts', content: 'x', version });
  assert.match(editedNote(c.id), /\n- src\/a\.ts$/);
  assert.equal(editedNote(c.id), '');
});

test('what is not text, or too big, is not opened as text', async () => {
  const c = await chat();
  writeFileSync(join(c.dir, 'bin'), Buffer.from([1, 0, 2]));
  writeFileSync(join(c.dir, 'latin.txt'), Buffer.from([0x63, 0xe0]));
  writeFileSync(join(c.dir, 'big.txt'), 'a'.repeat(2 * 1024 * 1024 + 1));
  writeFileSync(join(c.dir, 'i.png'), Buffer.from([1, 0, 2]));
  assert.equal((await c.get('open', { path: 'bin' })).body.not, 'text');
  assert.equal((await c.get('open', { path: 'latin.txt' })).body.not, 'text');
  assert.equal((await c.get('open', { path: 'big.txt' })).body.not, 'small');
  assert.equal((await c.get('open', { path: 'i.png' })).body.image, true);
  const image = await app.request(c.url('image', { path: 'i.png' }));
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal((await app.request(c.url('image', { path: 'src/a.ts' }))).status, 404);
});

test('nothing outside the folder can be reached', async () => {
  const c = await chat();
  symlinkSync(home, join(c.dir, 'link'));
  for (const path of ['../x', join(home, 'agents.json'), 'link/agents.json']) {
    assert.equal((await c.get('open', { path })).body.code, 'error.fileOutside', path);
    assert.equal((await c.send('PUT', 'save', { path, content: '', version: null })).body.code, 'error.fileOutside', path);
  }
  assert.deepEqual((await c.send('POST', 'versions', { paths: ['link/agents.json', 'gone'] })).body.versions, { 'link/agents.json': null, gone: null });
});

test('a chat that moved, or without a folder, says so', async () => {
  const c = await chat();
  await updateSessionWorkspace({ agentId: 'a', id: c.id }, { workingDir: home });
  assert.equal((await c.get('list')).body.code, 'error.chatMoved');
  const none = await chat({ folder: false });
  assert.equal((await none.get('list')).body.code, 'error.chatNoFolder');
  assert.equal((await c.get('open', { path: 'x' })).status, 409);
});

test('the agent is told of the open file in what it reads, not in what the chat shows', () => {
  const record: { content: string; expanded?: string } = { content: 'why here?' };
  addNote(record, openFileNote(undefined));
  assert.equal(record.expanded, undefined);
  addNote(record, openFileNote({ path: 'src/a.ts', from: 3, to: 9, unsaved: true }));
  assert.equal(record.content, 'why here?');
  assert.match(record.expanded!, /^why here\?\n\n\[Note from caretaker, not written by the user: .*lines 3-9 selected.*not saved.*\]\n- src\/a\.ts$/);
  assert.match(openFileNote({ path: 'a', from: 3 }), /cursor on line 3\. /);
});
