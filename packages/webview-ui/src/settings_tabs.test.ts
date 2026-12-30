import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsTabs } from './settings_tabs.js';

describe('settingsTabs', () => {
  test('compact shows the five surface-independent tabs', () => {
    assert.deepEqual(settingsTabs('compact').map((t) => t.id), ['general', 'providers', 'agents', 'plugins', 'mcp']);
  });

  test('sidebar shows every tab in order', () => {
    assert.deepEqual(settingsTabs('sidebar').map((t) => t.id),
      ['general', 'providers', 'projects', 'agents', 'supervisor', 'plugins', 'mcp', 'services', 'voice', 'memory', 'desktop', 'api', 'orchestration']);
  });
});
