import { mkdirSync, mkdtempSync, lstatSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'jsonc-parser';
import { addAgent, configureJetBrains, configureZed, zedAgentEntry, zedConfigDir } from './config_editor.js';

const entry = { type: 'custom', command: 'caretaker', args: ['acp'] };
const quiet = () => {};
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'ct-zed-'));

test('addAgent: keeps every other setting and comment', () => {
  const before = `// My settings
{
  // big
  "buffer_font_size": 16, // really
  "agent_servers": {
    // the other one
    "gemini": { "type": "registry" },
  },
  "theme": "One Dark" // last
}
`;
  const after = addAgent(before, entry);
  const settings = parse(after, [], { allowTrailingComma: true });
  assert.deepEqual(settings.agent_servers, { caretaker: entry, gemini: { type: 'registry' } });
  for (const line of before.split('\n')) assert.ok(after.includes(line), `lost: ${line}`);
});

test('addAgent: a file without agents, an empty one, a missing one', () => {
  const after = addAgent('{\n  "theme": "One Dark" // last\n}\n', entry);
  assert.ok(after.includes('"theme": "One Dark" // last'));
  assert.deepEqual(parse(after), { agent_servers: { caretaker: entry }, theme: 'One Dark' });
  for (const empty of ['', '{}', '{\n}\n']) {
    assert.deepEqual(JSON.parse(addAgent(empty, entry)), { agent_servers: { caretaker: entry } });
  }
});

test('addAgent: an entry already there, or a file it cannot read, is not touched', () => {
  assert.equal(addAgent('{"agent_servers":{"caretaker":{"command":"mine"}}}', entry), 'present');
  for (const bad of ['{"a": ', '[]', '{"agent_servers": 3}', '// nothing']) {
    assert.equal(addAgent(bad, entry), 'unreadable', bad);
  }
});

test('zedAgentEntry: by name when installed and on PATH, else by path; CARETAKER_HOME travels', async () => {
  const dir = tmp();
  const pkg = path.join(dir, 'node_modules', '@hyperwindmill', 'caretaker-cli', 'dist');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(path.join(pkg, 'index.js'), '');
  const bin = path.join(dir, 'caretaker');
  symlinkSync(path.join(pkg, 'index.js'), bin);
  assert.deepEqual(await zedAgentEntry(bin, { PATH: dir }, 'linux'), entry);
  assert.deepEqual(await zedAgentEntry(bin, { PATH: '/nowhere' }, 'linux'), {
    type: 'custom',
    command: process.execPath,
    args: [bin, 'acp'],
  });
  const checkout = path.join(dir, 'index.js');
  writeFileSync(checkout, '');
  const fromCheckout = await zedAgentEntry(checkout, { PATH: dir, CARETAKER_HOME: '/ct' }, 'linux');
  assert.deepEqual(fromCheckout.args, [checkout, 'acp']);
  assert.deepEqual(fromCheckout.env, { CARETAKER_HOME: '/ct' });
});

test('zedConfigDir: per system', () => {
  assert.equal(zedConfigDir({}, 'linux', '/h'), path.join('/h', '.config', 'zed'));
  assert.equal(zedConfigDir({ XDG_CONFIG_HOME: '/x' }, 'linux', '/h'), path.join('/x', 'zed'));
  assert.equal(zedConfigDir({ XDG_CONFIG_HOME: '/x' }, 'darwin', '/h'), path.join('/h', '.config', 'zed'));
  assert.equal(zedConfigDir({ APPDATA: '/a' }, 'win32', '/h'), path.join('/a', 'Zed'));
});

test('configureZed: writes through a linked file, once; without Zed it writes nothing', async () => {
  const dir = tmp();
  const dotfiles = path.join(tmp(), 'zed.json');
  writeFileSync(dotfiles, '{ "theme": "x" }');
  symlinkSync(dotfiles, path.join(dir, 'settings.json'));
  assert.equal(await configureZed(dir, '/x/index.js', quiet), 0);
  const written = readFileSync(dotfiles, 'utf8');
  assert.equal(parse(written).agent_servers.caretaker.type, 'custom');
  assert.ok(lstatSync(path.join(dir, 'settings.json')).isSymbolicLink());
  assert.equal(await configureZed(dir, '/x/index.js', quiet), 0);
  assert.equal(readFileSync(dotfiles, 'utf8'), written);
  assert.equal(await configureZed(path.join(dir, 'none'), '/x/index.js', quiet), 1);
});

test('configureJetBrains: makes the file with full paths, keeps the other agents, once', async () => {
  const dir = path.join(tmp(), '.jetbrains');
  const file = path.join(dir, 'acp.json');
  assert.equal(await configureJetBrains(dir, '/x/caretaker', quiet), 0);
  const { command, args, type } = JSON.parse(readFileSync(file, 'utf8')).agent_servers.caretaker;
  assert.deepEqual([command, args, type], [process.execPath, [path.resolve('/x/caretaker'), 'acp'], undefined]);

  const gemini = { command: '/g/gemini', args: ['--acp'] };
  writeFileSync(file, JSON.stringify({ default_mcp_settings: {}, agent_servers: { gemini } }, null, 2));
  assert.equal(await configureJetBrains(dir, '/x/caretaker', quiet), 0);
  const written = readFileSync(file, 'utf8');
  const config = JSON.parse(written);
  assert.deepEqual(config.default_mcp_settings, {});
  assert.deepEqual(config.agent_servers.gemini, gemini);
  assert.equal(config.agent_servers.caretaker.command, process.execPath);
  assert.equal(await configureJetBrains(dir, '/x/caretaker', quiet), 0);
  assert.equal(readFileSync(file, 'utf8'), written);

  writeFileSync(file, '{ "agent_servers": ');
  assert.equal(await configureJetBrains(dir, '/x/caretaker', quiet), 1);
  assert.equal(readFileSync(file, 'utf8'), '{ "agent_servers": ');
});
