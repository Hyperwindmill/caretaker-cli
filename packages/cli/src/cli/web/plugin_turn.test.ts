import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { pluginInstructionsBlock } from '../../plugins/extension_instructions.js';
import { onPluginToolCall, pluginToolName, type PluginToolCall } from '../../plugins/extension_tools.js';
import { savePlugins } from '../../store/json.js';
import type { AgentConfig, PluginRecord } from '../../types.js';
import { setTaskBridgeUrl } from './mcp_bridge.js';
import { pluginTurnExtras } from './plugin_turn.js';

const previousHome = process.env.CARETAKER_HOME;
let home: string;
const agent = (allowedTools: string[] = []) => ({ id: 'a1', allowedTools }) as unknown as AgentConfig;
const plugin = (id: string, approvedPermissions: string[]) =>
  ({
    id,
    name: 'My pets!',
    extensions: {
      requirements: {},
      pages: [
        { point: 'ui.backdrop', id: 'scene', entry: './a.js', permissions: ['session:instructions'] },
        { point: 'ui.view', id: 'mute', entry: './b.js', label: 'M', permissions: [] },
      ],
      selects: [],
      tools: [{ id: 'pose', description: 'Pose.', parameters: { type: 'object' }, page: 'scene' }],
      permissions: ['session:instructions', 'agent:tool'],
      warnings: [],
    },
    approvedPermissions,
  }) as unknown as PluginRecord;
const ALL = ['session:instructions', 'agent:tool'];

before(() => {
  home = mkdtempSync(path.join(tmpdir(), 'plugin-turn-'));
  process.env.CARETAKER_HOME = home;
});
after(() => {
  if (previousHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

test('a native agent gets the tool when it was picked, and the call reaches the page', async () => {
  await savePlugins({ sources: [], plugins: [plugin('p1', ALL)] });
  const name = pluginToolName('My pets!', 'pose');
  assert.equal(name, 'ext__My-pets-__pose');
  assert.deepEqual((await pluginTurnExtras(agent(), 'openai' as never, 's1')).tools, []);
  const { tools } = await pluginTurnExtras(agent([name]), 'openai' as never, 's1');
  assert.deepEqual(tools.map((t) => t.name), [name]);
  const calls: PluginToolCall[] = [];
  const stop = onPluginToolCall((call) => calls.push(call));
  await tools[0].execute({ pose: 'plan' }, {} as never);
  stop();
  await tools[0].execute({}, {} as never);
  assert.deepEqual(calls, [{ sessionId: 's1', page: 'p1/scene', tool: 'pose', args: { pose: 'plan' } }]);
});

test('external agents get it from the bridge, with one token a session', async () => {
  setTaskBridgeUrl('http://127.0.0.1:1/api/mcp/task');
  const token = async (session: string) => {
    const extras = await pluginTurnExtras(agent(), 'claude-code', session);
    assert.deepEqual(extras.tools, []);
    assert.deepEqual([...extras.approved], ['mcp__caretaker-plugins__ext__My-pets-__pose']);
    return extras.claudeCode!.extraMcpServers!['caretaker-plugins'].headers!.Authorization;
  };
  assert.equal(await token('s1'), await token('s1'));
  assert.notEqual(await token('s1'), await token('s2'));
});

test('instructions: only of a page that may give them, of a plugin that is on', async () => {
  const given = [
    { page: 'p1/scene', text: ' Speak like an owl. ' },
    { page: 'p1/mute', text: 'NO' },
    { page: 'other/scene', text: 'NO' },
  ];
  const block = await pluginInstructionsBlock(given);
  assert.match(block, /^<plugin-instructions plugin="My pets!">[^]*\n\nSpeak like an owl\.\n<\/plugin-instructions>$/);
  assert.doesNotMatch(block, /NO/);
  await savePlugins({ sources: [], plugins: [plugin('p1', ['agent:tool'])] });
  assert.equal(await pluginInstructionsBlock(given), '');
  assert.deepEqual((await pluginTurnExtras(agent(), 'claude-code', 's1')).claudeCode, undefined);
});
