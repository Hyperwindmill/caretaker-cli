import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirLabel, folderOf, groupByFolder, groupSessions, lastAgentIn } from './session_groups.js';

const now = new Date(2026, 11, 30, 9, 0);
const at = (id: string, d: Date) => ({ id, title: id, updatedAt: d.toISOString() });
const ids = (sessions: Parameters<typeof groupSessions>[0], pins: string[] = []) =>
  groupSessions(sessions, (s) => pins.includes(s.id), now).map((g) => [g.id, g.sessions.map((s) => s.id)]);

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

const folders = [
  { key: 'project:shop', name: 'Shop', path: '/code/shop', project: true as const },
  { key: 'project:api', name: 'API', path: '/code/shop/api', project: true as const },
  { key: '/notes', name: 'notes', path: '/notes' },
  { key: '', name: '', path: '' },
];
const chat = (id: string, folder: string, agentId = 'dev') => ({ ...at(id, now), folder, agentId, dir: '' });

test('folders follow their latest conversation, "no folder" is last', () => {
  const groups = groupByFolder([chat('a', ''), chat('b', '/notes'), chat('c', 'project:shop'), chat('d', '/notes')], folders);
  assert.deepEqual(
    groups.map((g) => [g.folder.name, g.sessions.map((s) => s.id)]),
    [['notes', ['b', 'd']], ['Shop', ['c']], ['', ['a']]],
  );
});

test('a directory belongs to the innermost project that contains it, else to itself', () => {
  assert.equal(folderOf('/code/shop/api/src', folders).key, 'project:api');
  assert.equal(folderOf('/code/shop/', folders).key, 'project:shop');
  assert.equal(folderOf('/code/shopping', folders).key, '/code/shopping');
  assert.equal(folderOf('/notes', folders).name, 'notes');
  assert.equal(folderOf('', folders).key, '');
  assert.equal(folderOf('C:\\code\\web\\src', [{ key: 'project:w', name: 'Web', path: 'C:\\code\\web', project: true }]).key, 'project:w');
  assert.equal(dirLabel('/code/shop/web', folders), 'Shop/web');
  assert.equal(dirLabel('/home/me/drafts', folders), 'drafts');
});

test('a new conversation takes the agent that last wrote in the folder', () => {
  const list = [chat('a', '/notes', 'writer'), chat('b', 'project:shop', 'dev'), chat('c', 'project:shop', 'writer')];
  assert.equal(lastAgentIn('project:shop', list), 'dev');
  assert.equal(lastAgentIn('/other', list), undefined);
});
