import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SlashEntry } from 'caretaker-types';
import { filterSlashEntries, slashQuery } from './slash_menu.js';

test('slashQuery is the name being typed, and nothing else', () => {
  assert.equal(slashQuery('/'), '');
  assert.equal(slashQuery('/de'), 'de');
  for (const text of ['', 'hi /de', '/debug ', '/debug it', '/debug\n']) assert.equal(slashQuery(text), null, text);
});

test('filterSlashEntries: prefix matches first, a path matches nothing', () => {
  const entries = ['redebug', 'Debug', 'plan'].map((name) => ({ name }) as SlashEntry);
  assert.deepEqual(filterSlashEntries(entries, 'de').map((e) => e.name), ['Debug', 'redebug']);
  assert.deepEqual(filterSlashEntries(entries, 'home/me'), []);
});
