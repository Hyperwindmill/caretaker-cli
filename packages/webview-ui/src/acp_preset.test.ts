import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AcpAgentPreset } from 'caretaker-types';
import { acpAgentOf, acpUpdateOf, installedVersion } from './acp_preset.js';

const preset = (id: string, dist: AcpAgentPreset['dist']): AcpAgentPreset => ({
  id, name: id, description: '', version: '2.0.0', dist, selfLoadedContextFiles: [],
});
const npx = (pkg: string) => ({ kind: 'npx' as const, command: 'npx', args: ['-y', pkg] });
const agents = [
  preset('claude-acp', npx('@agentclientprotocol/claude-agent-acp@0.120.1')),
  preset('codex-acp', npx('@agentclientprotocol/codex-acp@2.18.0')),
  preset('fast-agent', { kind: 'uvx', command: 'uvx', args: ['fast-agent-acp==0.10.66'] }),
  preset('antigravity-acp', { kind: 'binary', archive: 'https://x/a.tar.gz', cmd: './antigravity' }),
];
const antigravity = '/home/me/.caretaker/acp/antigravity-acp/1.6.2/antigravity';

test('acpAgentOf recognises an agent caretaker installed, whatever its version', () => {
  assert.equal(acpAgentOf({ command: antigravity }, agents), 'antigravity-acp');
  assert.equal(
    acpAgentOf({ command: 'C:\\Users\\me\\.caretaker\\acp\\antigravity-acp\\1.0\\cli.exe' }, agents),
    'antigravity-acp',
  );
});

test('acpAgentOf recognises an npx or uvx package with another version or none', () => {
  const run = (command: string, ...args: string[]) => acpAgentOf({ command, args }, agents);
  assert.equal(run('npx', '-y', '@agentclientprotocol/claude-agent-acp@0.30.0'), 'claude-acp');
  assert.equal(run('/usr/bin/npx', '@agentclientprotocol/codex-acp'), 'codex-acp');
  assert.equal(run('npx.cmd', '-y', '@agentclientprotocol/codex-acp@latest'), 'codex-acp');
  assert.equal(run('uvx', 'fast-agent-acp==0.9'), 'fast-agent');
  assert.equal(run('npx', '-y', 'fast-agent-acp'), undefined);
});

test('acpAgentOf falls back to the saved id, and the command wins over it', () => {
  assert.equal(acpAgentOf({ command: '/opt/antigravity', acpAgentId: 'antigravity-acp' }, agents), 'antigravity-acp');
  assert.equal(acpAgentOf({ command: antigravity, acpAgentId: 'antigravity-acp' }, []), 'antigravity-acp');
  assert.equal(
    acpAgentOf({ command: 'npx', args: ['@agentclientprotocol/codex-acp'], acpAgentId: 'claude-acp' }, agents),
    'codex-acp',
  );
});

test('acpAgentOf leaves a manual command alone', () => {
  assert.equal(acpAgentOf({ command: 'node', args: ['/src/acp/server.js'] }, agents), undefined);
  assert.equal(acpAgentOf({ command: '/src/acp/mine/build/server' }, agents), undefined);
  assert.equal(acpAgentOf({}, agents), undefined);
});

test('installedVersion reads the version of that agent only', () => {
  assert.equal(installedVersion(antigravity, 'antigravity-acp'), '1.6.2');
  assert.equal(installedVersion(antigravity, 'goose'), undefined);
  assert.equal(installedVersion('/opt/antigravity', 'antigravity-acp'), undefined);
});

const update = (command: string, args: string[] = []) => acpUpdateOf({ type: 'acp', command, args }, agents);

test('acpUpdateOf changes only the version and keeps the other arguments', () => {
  assert.deepEqual(update('npx', ['--yes', '@agentclientprotocol/claude-agent-acp@0.115.0', '--mine']), {
    agentId: 'claude-acp', from: '0.115.0', to: '0.120.1',
    args: ['--yes', '@agentclientprotocol/claude-agent-acp@0.120.1', '--mine'],
  });
  assert.deepEqual(update('uvx', ['fast-agent-acp==0.9.1'])?.args, ['fast-agent-acp==0.10.66']);
});

test('acpUpdateOf says nothing of a version that is current, newer or not fixed', () => {
  const claude = (v: string) => update('npx', ['-y', `@agentclientprotocol/claude-agent-acp${v}`]);
  for (const v of ['', '@latest', '@^0.115.0', '@0.120.1', '@0.120.2-preview.1', '@1.0.0']) {
    assert.equal(claude(v), undefined, v);
  }
  assert.equal(claude('@0.120.1-preview.2')?.to, '0.120.1');
  assert.equal(update('npx', ['-y', 'someone-else@0.1.0']), undefined);
  assert.equal(acpUpdateOf({ type: 'claude-code', command: antigravity }, agents), undefined);
});

test('acpUpdateOf sees an old agent caretaker installed, not one installed by hand', () => {
  assert.deepEqual(update(antigravity, ['--uid=']), { agentId: 'antigravity-acp', from: '1.6.2', to: '2.0.0' });
  assert.equal(update(antigravity.replace('1.6.2', '2.0.0')), undefined);
  assert.equal(
    acpUpdateOf({ type: 'acp', command: '/opt/antigravity', acpAgentId: 'antigravity-acp' }, agents),
    undefined,
  );
});
