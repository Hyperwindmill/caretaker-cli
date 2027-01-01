import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const home = mkdtempSync(path.join(tmpdir(), 'ct-retention-'));
process.env.CARETAKER_HOME = home;

import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, listForAgent, sessionFile, setSessionArchived } from '../../session/store.js';
import type { Task } from '../../store/db.js';
import { applyRetention } from './chat_retention.js';
import { liveChat } from './live_chat.js';
import { setUnread } from './unread_chats.js';
import { wakeTasks } from './wakes.js';

after(() => rmSync(home, { recursive: true, force: true }));

const DAY = 24 * 60 * 60 * 1000;
const json = (name: string, data: unknown) => writeFileSync(path.join(home, name), JSON.stringify(data));
const retention = (chatRetention?: unknown) => json('caretaker.json', { providers: [], chatRetention });
const chat = async (id: string, days: number) => {
  await createSession({ agentId: 'a', id, title: id });
  const at = new Date(Date.now() - days * DAY);
  utimesSync(sessionFile('a', id), at, at);
};
const listed = async () => (await listForAgent('a')).map((s) => s.meta.id).sort();
const exists = (id: string) => existsSync(sessionFile('a', id));

beforeEach(() => {
  rmSync(path.join(home, 'sessions'), { recursive: true, force: true });
  json('agents.json', [{ id: 'a', name: 'a' }]);
  json('ui-state.json', { pinnedSessions: ['a/pinned'] });
  wakeTasks([]);
});

test('without the setting nothing happens', async () => {
  await chat('old', 400);
  retention();
  assert.equal(await applyRetention(), 0);
  retention({ action: 'delete' });
  assert.equal(await applyRetention(), 0);
  assert.deepEqual(await listed(), ['old']);
});

for (const action of ['archive', 'delete'] as const) {
  test(`${action}: the old ones only, and none that is pinned or that something waits for`, async (t) => {
    for (const id of ['old', 'pinned', 'open', 'unread', 'coordinates']) await chat(id, 31);
    await chat('recent', 29);
    retention({ action, days: 30 });
    setUnread('unread', 'unread');
    wakeTasks([{ id: 't', status: 'active', origin: { agentId: 'a', sessionId: 'coordinates' } } as Task]);
    const watcher = () => {};
    const open = liveChat('open');
    open.join(watcher);
    t.after(() => {
      open.leave(watcher);
      setUnread('unread', null);
    });

    assert.equal(await applyRetention(), 1);
    assert.deepEqual(await listed(), ['coordinates', 'open', 'pinned', 'recent', 'unread']);
    assert.equal(exists('old'), action === 'archive');
  });
}

test('the archive is never emptied, and what is taken out of it starts again', async () => {
  await chat('kept', 90);
  await chat('restored', 90);
  await setSessionArchived({ agentId: 'a', id: 'kept' }, true);
  await setSessionArchived({ agentId: 'a', id: 'restored' }, true);
  await setSessionArchived({ agentId: 'a', id: 'restored' }, false);
  retention({ action: 'delete', days: 30 });
  assert.equal(await applyRetention(), 0);
  assert.ok(exists('kept'));
  assert.equal(await applyRetention(Date.now() + 31 * DAY), 1);
  assert.ok(exists('kept'));
  assert.ok(!exists('restored'));
});

test('nothing is deleted when the pins cannot be read', async () => {
  await chat('pinned', 90);
  writeFileSync(path.join(home, 'ui-state.json'), '{"pinned');
  retention({ action: 'delete', days: 30 });
  await assert.rejects(applyRetention());
  assert.ok(exists('pinned'));
});
