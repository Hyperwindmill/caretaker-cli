import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickerToolNames } from './picker.js';
import type { Tool } from './types.js';

const t = (name: string, hidden = false): Tool => ({
  name,
  description: name,
  parameters: { type: 'object', properties: {} },
  ...(hidden ? { hidden: true } : {}),
  execute: async () => ({ content: '' }),
});

test('pickerToolNames: builtin namespaces collapse into one wildcard, hidden tools drop', () => {
  assert.deepEqual(
    pickerToolNames([
      t('read_file'),
      t('mcp__task__task_create'),
      t('mcp__task__task_delete'),
      t('mcp__memory__memory_read', true),
      t('bash'),
    ]),
    ['read_file', 'bash', 'mcp__task__*'],
  );
});
