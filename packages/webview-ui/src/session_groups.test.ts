import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSessions } from './session_groups.js';

const now = new Date(2026, 11, 30, 9, 0);
const at = (id: string, d: Date) => ({ id, title: id, updatedAt: d.toISOString() });
const ids = (sessions: Parameters<typeof groupSessions>[0], pins: string[] = []) =>
  groupSessions(sessions, (id) => pins.includes(id), now).map((g) => [g.id, g.sessions.map((s) => s.id)]);

test('groups by calendar day, not by elapsed hours', () => {
  assert.deepEqual(
    ids([
      at('morning', new Date(2026, 11, 30, 0, 5)),
      at('late', new Date(2026, 11, 29, 23, 55)),
      at('two', new Date(2026, 11, 28)),
      at('seven', new Date(2026, 11, 23)),
      at('eight', new Date(2026, 11, 22)),
      at('thirty', new Date(2026, 10, 30)),
      at('old', new Date(2026, 10, 29)),
    ]),
    [
      ['today', ['morning']],
      ['yesterday', ['late']],
      ['week', ['two', 'seven']],
      ['month', ['eight', 'thirty']],
      ['older', ['old']],
    ],
  );
});

test('leaves out empty groups', () => {
  assert.deepEqual(ids([]), []);
  assert.deepEqual(ids([at('a', now)]), [['today', ['a']]]);
});

test('pinned conversations come first, out of their date group', () => {
  assert.deepEqual(ids([at('a', now), at('b', now), at('old', new Date(2026, 1, 1))], ['old', 'gone']), [
    ['pinned', ['old']],
    ['today', ['a', 'b']],
  ]);
});

test('a future date is today, a malformed one is older', () => {
  assert.deepEqual(ids([at('f', new Date(2027, 0, 2)), { id: 'x', title: 'x', updatedAt: '' }]), [
    ['today', ['f']],
    ['older', ['x']],
  ]);
});
