import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { PluginRecord } from '../types.js';
import { discoverPluginExtensions, extensionsActive, parseExtensions } from './extensions.js';
import { discoverPlugins } from './manifest.js';

const avatar = { id: 'avatar', entry: './ui/avatar.js', permissions: ['session:state'] };
const file = (backdrop: unknown[], more: object = {}) => ({ version: 1, extensions: { 'ui.backdrop': backdrop }, ...more });

test('a valid file gives its pages and requirements', () => {
  assert.deepEqual(parseExtensions(file([avatar], { requirements: { react: '19' } })), {
    requirements: { react: '19' },
    pages: [{ point: 'ui.backdrop', ...avatar }],
    selects: [],
    tools: [],
    permissions: ['session:state'],
    warnings: [],
  });
  assert.deepEqual(parseExtensions(file([{ id: 'a', entry: './a.mjs' }])).pages[0].permissions, []);
});

test('a file this caretaker cannot honour is blocked as a whole, and says why', () => {
  const blocked = (raw: unknown, reason: RegExp) => {
    const found = parseExtensions(raw);
    assert.match(found.blocked ?? '', reason);
    assert.deepEqual(found.pages, []);
  };
  blocked([], /JSON object/);
  blocked({ version: 2, extensions: {} }, /version 2/);
  blocked({ version: 1 }, /"extensions"/);
  blocked(file([avatar], { requirements: { vue: '3' } }), /"vue"/);
  blocked(file([avatar], { requirements: { react: '18' } }), /react "18".*provides 19/);
  blocked(file([avatar], { requirements: { constructor: '1' } }), /"constructor"/);
});

test('an entry that cannot work is skipped with a warning, the others stay', () => {
  const found = parseExtensions({
    version: 1,
    extensions: {
      'ui.future': [],
      'ui.backdrop': [
        avatar,
        avatar,
        { ...avatar, id: 'Bad Id' },
        { ...avatar, id: 'b', entry: '../outside.js' },
        { ...avatar, id: 'c', entry: './a/../../outside.js' },
        { ...avatar, id: 'd', entry: './.git/hook.js' },
        { ...avatar, id: 'e', entry: './page.html' },
        { ...avatar, id: 'f', permissions: ['disk:write'] },
        null,
      ],
    },
  });
  assert.deepEqual(found.pages.map((p) => p.id), ['avatar']);
  assert.equal(found.warnings.length, 9);
});

test('menus, tools and views, each tied to a page of the plugin', () => {
  const select = { id: 'who', type: 'select', label: 'Companion', page: 'avatar' };
  const tool = { id: 'pose', description: 'Strike a pose.', parameters: { type: 'object' }, page: 'avatar' };
  const view = { id: 'edit', entry: './ui/edit.js', label: 'Companions', permissions: ['write:~/.claude/companions'] };
  const found = parseExtensions({
    version: 1,
    extensions: {
      'ui.backdrop': [avatar],
      'ui.view': [view, { ...view, id: 'avatar' }, { ...view, id: 'b', label: 'A label that is too long' }],
      'ui.composer': [select, { ...select, id: 'x', type: 'button' }, { ...select, id: 'y', page: 'nope' }, { ...select, id: 'v', remember: 'never' }, { ...select, id: 'theme', remember: 'all' }],
      'agent.tool': [tool, { ...tool, id: 'z', parameters: { type: 'string' } }, { ...tool, id: 'w', description: '' }],
    },
  });
  assert.deepEqual(found.pages.map((p) => [p.point, p.id, p.label]), [
    ['ui.backdrop', 'avatar', undefined],
    ['ui.view', 'edit', 'Companions'],
  ]);
  assert.deepEqual(found.selects, [
    { id: 'who', label: 'Companion', page: 'avatar' },
    { id: 'theme', label: 'Companion', page: 'avatar', remember: 'all' },
  ]);
  assert.deepEqual(found.tools, [tool]);
  assert.deepEqual(found.permissions, ['session:state', 'write:~/.claude/companions', 'agent:tool']);
  assert.equal(found.warnings.length, 7);
});

test('a section of the panel has a title and a height', () => {
  const box = { id: 'box', entry: './ui/box.js', label: 'Owl' };
  const found = parseExtensions({ version: 1, extensions: { 'ui.panel': [box, { ...box, id: 'b', height: 100 }, { ...box, id: 'c', height: 5000 }, { ...box, id: 'd', label: '' }] } });
  assert.deepEqual(found.pages.map((p) => [p.point, p.id, p.label, p.height]), [
    ['ui.panel', 'box', 'Owl', 220],
    ['ui.panel', 'b', 'Owl', 100],
  ]);
  assert.equal(found.warnings.length, 2);
});

test('file permissions name a plain path of the home', () => {
  const asks = (permission: string) => parseExtensions(file([{ ...avatar, permissions: [permission] }])).pages.length === 1;
  for (const good of ['read:~/.claude/companions', 'write:~/notes/a b.json']) assert.ok(asks(good), good);
  for (const bad of ['read:~', 'read:~/', 'write:/etc', 'read:~/a/../b', 'read:~/a//b', 'read:~/a\\b', 'delete:~/a', 'read:~me/a']) assert.ok(!asks(bad), bad);
});

test('discovery: no file, broken JSON, missing entry, caretaker-only plugin', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ext-'));
  try {
    assert.equal(await discoverPluginExtensions(dir), undefined);
    mkdirSync(path.join(dir, '.caretaker-plugin'));
    const write = (text: string) => writeFileSync(path.join(dir, '.caretaker-plugin/extensions.json'), text);
    write('{');
    assert.match((await discoverPluginExtensions(dir))?.blocked ?? '', /not valid JSON/);
    write(JSON.stringify(file([avatar], { name: 'mine' })));
    const missing = await discoverPluginExtensions(dir);
    assert.deepEqual(missing?.pages, []);
    assert.match(missing?.warnings[0] ?? '', /does not exist/);
    mkdirSync(path.join(dir, 'ui'));
    writeFileSync(path.join(dir, 'ui/avatar.js'), '');
    assert.equal((await discoverPluginExtensions(dir))?.pages.length, 1);
    const [plugin] = await discoverPlugins(dir);
    assert.equal(plugin.name, 'mine');
    assert.equal(plugin.manifestKind, 'caretaker-plugin');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extensions run only when on, and only with what was approved', () => {
  const plugin = (approvedPermissions?: string[]) =>
    ({ extensions: parseExtensions(file([avatar])), approvedPermissions }) as PluginRecord;
  assert.equal(extensionsActive(plugin()), false);
  assert.equal(extensionsActive(plugin([])), false);
  assert.equal(extensionsActive(plugin(['session:state'])), true);
  assert.equal(extensionsActive({} as PluginRecord), false);
  const old = plugin(['session:state']);
  delete (old.extensions as { permissions?: unknown }).permissions;
  assert.equal(extensionsActive(old), false); // stored before the field existed
});
