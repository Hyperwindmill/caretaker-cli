import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { pluginFileRequest, type FileRequest } from './extension_files.js';

const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CARETAKER_HOME: process.env.CARETAKER_HOME };
let home: string;
const at = (rel: string) => path.join(home, rel);
const GRANTS = ['write:~/pets', 'read:~/shared', 'write:~/one.json'];
const ask = (req: FileRequest, grants = GRANTS) => pluginFileRequest(grants, req) as Promise<any>;
const refused = (req: FileRequest, code: string, grants?: string[]) =>
  assert.rejects(ask(req, grants), (err: any) => (assert.equal(err.code, code, JSON.stringify(req)), true));

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'ext-files-'));
  process.env.HOME = process.env.USERPROFILE = home;
  process.env.CARETAKER_HOME = at('.caretaker');
  for (const dir of ['shared', '.caretaker', 'secret']) mkdirSync(at(dir));
  writeFileSync(at('shared/a.txt'), 'a');
  writeFileSync(at('secret/key'), 'k');
  writeFileSync(at('.caretaker/plugins.json'), '{}');
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

test('a new file, its change, its removal', async () => {
  assert.deepEqual(await ask({ op: 'list', path: '~/pets' }), []);
  assert.equal(await ask({ op: 'read', path: '~/pets/zed/pet.json' }), null);
  const { version } = await ask({ op: 'write', path: '~/pets/zed/pet.json', content: '{}', version: null });
  assert.deepEqual(await ask({ op: 'list', path: '~/pets' }), [{ name: 'zed', kind: 'folder' }]);
  assert.deepEqual(await ask({ op: 'read', path: '~/pets/zed/pet.json' }), { content: '{}', version });
  await refused({ op: 'remove', path: '~/pets/zed' }, 'failed'); // not empty
  await ask({ op: 'remove', path: '~/pets/zed/pet.json', version });
  await ask({ op: 'remove', path: '~/pets/zed' });
  assert.equal(existsSync(at('pets/zed')), false);
});

test('a file changed by another program is not overwritten or removed', async () => {
  const { version } = await ask({ op: 'write', path: '~/one.json', content: '1', version: null });
  writeFileSync(at('one.json'), '2');
  await refused({ op: 'write', path: '~/one.json', content: '3', version }, 'changed');
  await refused({ op: 'write', path: '~/one.json', content: '3', version: null }, 'changed');
  await refused({ op: 'write', path: '~/one.json', content: '3' }, 'invalid');
  await refused({ op: 'remove', path: '~/one.json', version }, 'changed');
  assert.equal(readFileSync(at('one.json'), 'utf8'), '2');
  const two = [0, 1].map(async (n) => ask({ op: 'write', path: '~/pets/x', content: String(n), version: null }).then(() => 'ok', (e) => e.code));
  assert.deepEqual(await Promise.all(two), ['ok', 'changed']);
});

test('nothing outside what was granted, by name or through a link', async () => {
  await refused({ op: 'write', path: '~/shared/a.txt', content: 'x', version: null }, 'denied'); // read only
  assert.equal((await ask({ op: 'read', path: '~/shared/a.txt' })).content, 'a');
  for (const p of ['~/secret/key', '~/pets/../secret/key', '~/petsy/a', '~/one.json.bak', '/etc/passwd', `${home}/pets/a`, '~', '', undefined, 7]) {
    await refused({ op: 'read', path: p }, 'denied');
  }
  symlinkSync(at('secret'), at('shared/link'));
  await refused({ op: 'read', path: '~/shared/link/key' }, 'denied');
  await refused({ op: 'list', path: '~/shared/link' }, 'denied');
  mkdirSync(at('pets'));
  symlinkSync(at('secret'), at('pets/link'));
  await refused({ op: 'write', path: '~/pets/link/new', content: 'x', version: null }, 'denied');
  assert.equal(existsSync(at('secret/new')), false);
});

test("caretaker's own state is out of reach whatever was granted", async () => {
  await refused({ op: 'read', path: '~/.caretaker/plugins.json' }, 'denied', ['write:~/.caretaker']);
});

test('binary content travels as base64', async () => {
  const content = Buffer.from([0, 255, 128]).toString('base64');
  await ask({ op: 'write', path: '~/pets/p.png', content, encoding: 'base64', version: null });
  assert.deepEqual([...readFileSync(at('pets/p.png'))], [0, 255, 128]);
  assert.equal((await ask({ op: 'read', path: '~/pets/p.png', encoding: 'base64' })).content, content);
});
