import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { AgentConfig, PluginRecord, SlashEntry } from '../types.js';
import { compactRequest, withCompact, expandSkill, expandSlashInput, filterSlashEntries, listSlashEntries } from './slash.js';
import { expandTemplate } from './loader.js';
import { saveAcpCommands } from '../harness/acp_commands.js';
import { savePlugins } from '../store/json.js';

const agent = { id: 'a', name: 'a', plugins: ['kit'] } as unknown as AgentConfig;
const native = { name: 'n', type: undefined };

describe('slash entries', () => {
  let home: string;
  const previous = process.env.CARETAKER_HOME;

  before(async () => {
    home = mkdtempSync(path.join(tmpdir(), 'caretaker-slash-'));
    process.env.CARETAKER_HOME = path.join(home, 'state');
    const root = path.join(home, 'src');
    for (const [dir, body] of [
      ['debug', '# Debug\nrun awk "{print $1}"'],
      ['two', 'Two words'],
    ]) {
      mkdirSync(path.join(root, 'skills', dir), { recursive: true });
      writeFileSync(path.join(root, 'skills', dir, 'SKILL.md'), body);
    }
    const plugin = {
      id: 'p',
      sourceId: 's',
      name: 'kit',
      description: null,
      manifestKind: 'cc-plugin',
      relPath: '.',
      rawManifest: {},
      commands: {
        release: { body: 'Release $1. All: $ARGUMENTS', argumentHint: '<version>' },
        both: { body: 'the command' },
      },
      skills: {
        debug: { name: 'debug', description: 'Find the cause', relPath: 'skills/debug/SKILL.md' },
        both: { name: 'both', relPath: 'skills/debug/SKILL.md' },
        'Two words': { name: 'Two words', relPath: 'skills/two/SKILL.md' },
        gone: { name: 'gone', relPath: 'skills/gone/SKILL.md' },
      },
    } as PluginRecord;
    await savePlugins({
      sources: [{ id: 's', kind: 'local', url: root }] as never,
      plugins: [plugin, { ...plugin, id: 'q', name: 'inactive', commands: { hidden: { body: 'x' } } }],
    });
  });

  after(async () => {
    if (previous === undefined) delete process.env.CARETAKER_HOME;
    else process.env.CARETAKER_HOME = previous;
    await rm(home, { recursive: true, force: true });
  });

  it('lists the commands then the skills of the active plugins, a command hiding its namesake', async () => {
    const entries = await listSlashEntries(agent, native);
    assert.deepEqual(
      entries.map((e) => `${e.kind}:${e.name}`),
      ['command:release', 'command:both', 'skill:debug', 'skill:Two-words', 'skill:gone'],
    );
  });

  it('offers nothing and expands nothing for external agents', async () => {
    for (const type of ['claude-code', 'acp'] as const) {
      assert.deepEqual(await listSlashEntries(agent, { name: 'n', type }), []);
      assert.equal(await expandSlashInput('/release 1', agent, { name: 'n', type }), null);
    }
  });

  it("offers an ACP agent's own commands, as long as it runs on the provider that sent them", async () => {
    await saveAcpCommands(agent.id, 'codex', [
      { name: 'review', description: 'Review changes', input: { hint: 'instructions' } },
      { name: 'not usable', description: '' },
    ]);
    assert.deepEqual(await listSlashEntries(agent, { name: 'codex', type: 'acp' }), [
      { kind: 'command', name: 'review', description: 'Review changes', argumentHint: 'instructions', source: 'codex' },
    ]);
    assert.deepEqual(await listSlashEntries(agent, { name: 'other', type: 'acp' }), []);
    assert.equal(await expandSlashInput('/review it', agent, { name: 'codex', type: 'acp' }), null);
  });

  it('prefers what an ACP agent offered in the same directory', async () => {
    const codex = { name: 'codex', type: 'acp' as const };
    const names = async (dir?: string) => (await listSlashEntries({ ...agent, id: 'b' }, codex, dir)).map((e) => e.name);
    await saveAcpCommands('b', 'codex', [{ name: 'deploy' }], '/shop');
    await saveAcpCommands('b', 'codex', [{ name: 'lint' }], '/api');
    assert.deepEqual(await names('/shop'), ['deploy']);
    assert.deepEqual(await names('/never/seen'), ['lint']);
  });

  it('expands a command with its arguments', async () => {
    assert.equal(await expandSlashInput('/release 1.2 now', agent, native), 'Release 1.2. All: 1.2 now');
    assert.equal(await expandSlashInput('/both', agent, native), 'the command');
  });

  it('loads a skill, with the request after it and its shell snippets intact', async () => {
    const text = await expandSlashInput('/debug the login\nfails', agent, native);
    assert.match(text!, /<skill name="debug">\n# Debug\nrun awk "\{print \$1\}"\n<\/skill>/);
    assert.match(text!, /The user's request: the login\nfails$/);
    assert.match((await expandSlashInput('/Two-words', agent, native))!, /Two words\n<\/skill>$/);
  });

  it('leaves paths, unknown names and other plugins alone', async () => {
    for (const input of ['hello', '/', '/home/me/file.ts look', '/nope', '/hidden', '/constructor', ' /debug']) {
      assert.equal(await expandSlashInput(input, agent, native), null, input);
    }
  });

  it('fails when the skill file is missing', async () => {
    await assert.rejects(expandSlashInput('/gone', agent, native), /Skill "gone" could not be read/);
  });
});

it('expandSkill puts the arguments where $ARGUMENTS is', () => {
  const text = expandSkill('s', 'Look at $ARGUMENTS.', 'a $& b');
  assert.match(text, /Look at a \$& b\./);
  assert.doesNotMatch(text, /user's request/);
});

it('expandTemplate does not expand what the user typed', () => {
  assert.equal(expandTemplate('say $ARGUMENTS', ['x'], '$1 $&'), 'say $1 $&');
});

it('filterSlashEntries puts prefix matches first', () => {
  const entries = ['redebug', 'Debug', 'plan'].map((name) => ({ name }) as SlashEntry);
  assert.deepEqual(filterSlashEntries(entries, 'de').map((e) => e.name), ['Debug', 'redebug']);
  assert.equal(filterSlashEntries(entries, '').length, 3);
});

it('/compact is caretaker\'s, unless a plugin or an external agent has its own', () => {
  const own = withCompact([], {});
  assert.equal(compactRequest('/compact  the port ', own), 'the port');
  assert.equal(compactRequest('/compact', own), '');
  assert.equal(compactRequest('/compacted', own), null);
  assert.equal(compactRequest('do /compact', own), null);
  const plugins = [{ kind: 'command' as const, name: 'compact', source: 'p' }];
  assert.equal(compactRequest('/compact', withCompact(plugins, {})), null);
  assert.deepEqual(withCompact([], { type: 'acp' }), []);
});
