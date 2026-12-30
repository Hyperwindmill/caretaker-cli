import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// File-scope env: must be set before importing anything that resolves CARETAKER_HOME.
process.env.CARETAKER_HOME = mkdtempSync(path.join(os.tmpdir(), 'ct-plugin-choices-'));

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtensions } from '../../plugins/extensions.js';
import { loadUiState, savePlugins, saveUiState } from '../../store/json.js';
import type { PluginRecord } from '../../types.js';
import { rememberPluginChoice, startingPluginChoices } from './plugin_choices.js';

async function installPlugin(remember: Record<string, string>) {
  const extensions = parseExtensions({
    version: 1,
    extensions: {
      'ui.backdrop': [{ id: 'avatar', entry: './a.js' }],
      'ui.composer': ['who', 'theme'].map((id) => ({ id, type: 'select', label: id, page: 'avatar', remember: remember[id] })),
    },
  });
  const plugin = { id: 'p', name: 'P', extensions, approvedPermissions: [] } as unknown as PluginRecord;
  await savePlugins({ sources: [], plugins: [plugin] });
}

test('a new session starts with the last choice of its agent, or of any agent for a menu that asks so', async () => {
  // From a version that kept one choice for every agent.
  await saveUiState({ lastProjectId: 'x', pluginChoices: { 'p/who': 'old' } });
  await installPlugin({ theme: 'all' });
  assert.deepEqual(await startingPluginChoices('a'), {});

  await rememberPluginChoice('a', 'p/who', 'owl');
  await rememberPluginChoice('a', 'p/theme', 'dark');
  await rememberPluginChoice('b', 'p/who', 'fox');
  await rememberPluginChoice('b', 'p/theme', 'light');
  assert.deepEqual(await startingPluginChoices('a'), { 'p/who': 'owl', 'p/theme': 'light' });
  assert.deepEqual(await startingPluginChoices('b'), { 'p/who': 'fox', 'p/theme': 'light' });
  assert.deepEqual(await startingPluginChoices('new'), { 'p/theme': 'light' });
  assert.deepEqual(await startingPluginChoices(undefined), { 'p/theme': 'light' });
  assert.equal((await loadUiState()).lastProjectId, 'x');

  // The plugin changes its mind: both kinds are already known.
  await installPlugin({ who: 'all' });
  assert.deepEqual(await startingPluginChoices('a'), { 'p/who': 'fox', 'p/theme': 'dark' });
});
