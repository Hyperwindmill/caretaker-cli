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
});
