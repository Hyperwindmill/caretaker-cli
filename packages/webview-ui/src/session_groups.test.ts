import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirLabel, folderOf, groupByFolder, groupSessions, lastAgentIn, searchSessions, searchTasks } from './session_groups.js';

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

test('folders by name, whatever the case, with "no folder" still last', () => {
  const list = [chat('a', ''), chat('b', 'project:shop'), chat('c', '/notes'), chat('d', 'project:api')];
  assert.deepEqual(groupByFolder(list, folders, 'name').map((g) => g.folder.name), ['API', 'notes', 'Shop', '']);
});

test('a search looks in titles and folder names, and in paths when it has a slash', () => {
  const list = [
    { ...chat('a', 'project:shop'), title: 'Perché è lento?', dir: '/home/me/shop' },
    { ...chat('b', '/notes'), title: 'Spesa', dir: '/home/me/notes' },
  ];
  const find = (query: string) => searchSessions(list, (s) => (s.folder === '/notes' ? 'notes' : 'Shop'), query).map((s) => s.id);
  assert.deepEqual(find('  '), ['a', 'b']);
  assert.deepEqual(find('PERCHE'), ['a']);
  assert.deepEqual(find('shop lento'), ['a']);
  assert.deepEqual(find('shop spesa'), []);
  assert.deepEqual(find('note'), ['b']);
  assert.deepEqual(find('home'), []);
  assert.deepEqual(find('me/notes'), ['b']);
});

const openTask = (id: string, projectId: string, createdAt: string) =>
  ({ id, title: `Fix ${id}`, projectId, projectName: `Project ${projectId}`, status: 'draft', steps: 0, stepsDone: 0, createdAt }) as const;

test('tasks go in the folder of their project, also when it has no conversation', () => {
  const site = { key: 'project:site', name: 'Site', path: '/site', project: true as const };
  const chat = { ...at('chat', new Date('2026-12-02T00:00:00Z')), folder: 'project:site', dir: '/site' };
  const groups = groupByFolder([chat], [site], 'recent', [
    openTask('a', 'site', '2026-12-01T00:00:00Z'),
    openTask('b', 'other', '2026-12-03T00:00:00Z'),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.folder.name, g.sessions.length, g.tasks.map((t) => t.id)]),
    [['Project other', 0, ['b']], ['Site', 1, ['a']]],
  );
});

test('finds a task by title and project', () => {
  const tasks = [openTask('a', 'site', ''), openTask('b', 'other', '')];
  assert.deepEqual(searchTasks(tasks, 'fix OTHER').map((t) => t.id), ['b']);
  assert.equal(searchTasks(tasks, '').length, 2);
});
