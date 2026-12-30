import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Hono } from 'hono';
import { createSource, listPlugins, refreshSource, setPluginExtensions } from '../../plugins/source_manager.js';
import { isApiPath } from './api_access.js';
import { guardWebFetch } from './origin_guard.js';
import { appPageCsp, listPluginPages, registerPluginUi } from './plugin_ui.js';

let root: string;
let source: string;
let id: string;
const app = new Hono();
const previousHome = process.env.CARETAKER_HOME;

const get = (url: string, headers: Record<string, string> = {}) =>
  app.request(`http://127.0.0.1:3000${url}`, { headers: { host: '127.0.0.1:3000', ...headers } });
const declare = (permissions: string[]) =>
  writeFileSync(
    path.join(root, 'plugin/.caretaker-plugin/extensions.json'),
    JSON.stringify({
      version: 1,
      name: 'scene',
      requirements: { react: '19' },
      extensions: { 'ui.backdrop': [{ id: 'a', entry: './ui/a b.js', permissions }] },
    }),
  );

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'plugin-ui-'));
  process.env.CARETAKER_HOME = path.join(root, 'home');
  for (const dir of ['home', 'plugin/.caretaker-plugin', 'plugin/ui', 'plugin/.git', 'runtime']) mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, 'plugin/ui/a b.js'), 'export default 1');
  writeFileSync(path.join(root, 'plugin/ui/notes.txt'), 'x');
  writeFileSync(path.join(root, 'plugin/.git/x.js'), 'x');
  writeFileSync(path.join(root, 'secret.js'), 'secret');
  writeFileSync(path.join(root, 'runtime/boot.js'), 'boot');
  symlinkSync(path.join(root, 'secret.js'), path.join(root, 'plugin/ui/link.js'));
  declare([]);
  registerPluginUi(app, path.join(root, 'runtime'));
  source = (await createSource({ kind: 'path', url: path.join(root, 'plugin') })).id;
  await refreshSource(source);
  id = (await listPlugins())[0].id;
});

after(() => {
  if (previousHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = previousHome;
  rmSync(root, { recursive: true, force: true });
});

test('nothing is served until the user turns the extensions on', async () => {
  assert.deepEqual(await listPluginPages(), []);
  assert.equal((await get(`/plugin-ui/${id}/page/a`)).status, 404);
  assert.equal((await get(`/plugin-ui/${id}/files/ui/a%20b.js`)).status, 404);
  assert.equal(await setPluginExtensions('nope', []), false);
  assert.equal(await setPluginExtensions(id, []), true);
  assert.equal((await listPluginPages()).length, 1);
});

test('a page is sandboxed and can reach its own files only', async () => {
  const [{ src }] = await listPluginPages();
  const res = await get(src, { 'x-forwarded-host': "evil.com; script-src *" });
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /^sandbox allow-scripts; default-src 'none'; /);
  assert.ok(csp.includes(`connect-src 127.0.0.1:3000/plugin-ui/${id}/files/;`));
  assert.ok(!csp.includes('evil'));
  const html = await res.text();
  assert.ok(html.includes(`content="/plugin-ui/${id}/files/ui/a%20b.js"`));
  assert.match(html, /"react":"\/plugin-ui\/_runtime\/react\.js"/);
  assert.equal((await get(`/plugin-ui/${id}/page/other`)).status, 404);
});

test('files: only known types inside the plugin, none hidden, no link out', async () => {
  const ok = await get(`/plugin-ui/${id}/files/ui/a%20b.js`);
  assert.equal(await ok.text(), 'export default 1');
  assert.equal(ok.headers.get('access-control-allow-origin'), '*');
  assert.equal(ok.headers.get('content-security-policy'), 'sandbox');
  for (const rel of ['ui/link.js', 'ui/notes.txt', '.git/x.js', '..%2Fsecret.js', 'ui/..%2F..%2Fsecret.js', '%E0%A4%A', 'ui/none.js', 'ui', '']) {
    assert.equal((await get(`/plugin-ui/${id}/files/${rel}`)).status, 404, rel);
  }
  assert.equal(await (await get('/plugin-ui/_runtime/boot.js')).text(), 'boot');
  assert.equal((await get('/plugin-ui/_runtime/..%2F..%2Fsecret.js')).status, 404);
});

test('an update that asks for more stops the page until it is approved again', async () => {
  declare(['session:state']);
  await refreshSource(source);
  assert.equal((await listPlugins())[0].id, id);
  assert.deepEqual(await listPluginPages(), []);
  await setPluginExtensions(id, ['session:state', 'made:up']);
  assert.deepEqual((await listPlugins())[0].approvedPermissions, ['session:state']);
  await refreshSource(source);
  assert.deepEqual((await listPluginPages())[0].permissions, ['session:state']);
  await setPluginExtensions(id, null);
  assert.deepEqual(await listPluginPages(), []);
});

test('the files route answers for the page that is on, and only what it was granted', async () => {
  const home = process.env.HOME;
  process.env.HOME = path.join(root, 'user');
  try {
    mkdirSync(path.join(root, 'user/notes'), { recursive: true });
    const ask = async (body: unknown) => {
      const res = await app.request(`http://127.0.0.1:3000/plugin-ui/${id}/page/a/files`, { method: 'POST', body: JSON.stringify(body) });
      return [res.status, await res.json()];
    };
    assert.equal((await ask({ op: 'list', path: '~/notes' }))[0], 404); // off
    declare(['write:~/notes']);
    await refreshSource(source);
    await setPluginExtensions(id, ['write:~/notes']);
    const [status, { result }] = await ask({ op: 'write', path: '~/notes/a.txt', content: 'hi', version: null });
    assert.equal(status, 200);
    assert.deepEqual(await ask({ op: 'read', path: '~/notes/a.txt' }), [200, { result: { content: 'hi', version: result.version } }]);
    assert.equal((await ask({ op: 'write', path: '~/notes/a.txt', content: 'x', version: null }))[0], 409);
    assert.equal((await ask({ op: 'read', path: '~/other.txt' }))[0], 403);
    assert.equal((await ask({ op: 'boom', path: '~/notes' }))[0], 400);
  } finally {
    process.env.HOME = home;
  }
});

test('the origin guard lets a page without an origin read plugin files, and nothing else', async () => {
  const guarded = guardWebFetch(() => new Response('ok'));
  const status = async (url: string, init: RequestInit = {}, host = '127.0.0.1:3000') =>
    (await guarded(new Request(`http://${host}${url}`, { ...init, headers: { host, origin: 'null' } }))).status;
  assert.equal(await status('/plugin-ui/_runtime/react.js'), 200);
  assert.equal(await status('/plugin-ui/_runtime/react.js', {}, 'evil.com:3000'), 403);
  assert.equal(await status('/plugin-ui/p/page/a/files', { method: 'POST' }), 403);
  assert.equal(await status('/api/projects'), 403);
  assert.equal(isApiPath('/plugin-ui/_runtime/react.js'), false);
});

test('the app may frame plugin pages only', () => {
  assert.equal(appPageCsp(new Headers({ host: 'box:3000', 'x-forwarded-host': 'care.example.com' })), 'frame-src box:3000/plugin-ui/ care.example.com/plugin-ui/ box:3000/canvas/ care.example.com/canvas/');
  assert.equal(appPageCsp(new Headers({ host: 'a b' })), "frame-src 'none'");
});
