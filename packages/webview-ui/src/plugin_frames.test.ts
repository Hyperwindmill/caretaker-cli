import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gateFrameMessage, listenToFrame, pageContext, sessionStateOf } from './plugin_frames.js';
import { extensionsView } from './plugin_extensions.js';
import { parseViewToHost } from './bridge.js';
import type { PluginRecord } from 'caretaker-types';

const send = (source: unknown, data: unknown) => {
  let stopped = false;
  gateFrameMessage({ source, data, stopImmediatePropagation: () => (stopped = true) } as unknown as MessageEvent, 'app');
  return stopped;
};

test('only the app itself reaches the app; a frame reaches its own listener', () => {
  const heard: unknown[] = [];
  const stop = listenToFrame('frame', (d) => heard.push(d));
  assert.equal(send(null, 'server'), false); // ws frames are re-dispatched without a source
  assert.equal(send('app', 'own'), false);
  assert.equal(send('frame', 'hello'), true);
  assert.equal(send('stranger', 'forged'), true);
  stop();
  assert.equal(send('frame', 'late'), true);
  assert.deepEqual(heard, ['hello']);
});

test('the session state a page sees, and only with the permission', () => {
  const chat = (status: string, pendingConfirms: unknown[] = []) => sessionStateOf({ status, pendingConfirms } as never);
  assert.equal(chat('idle'), 'idle');
  assert.equal(chat('streaming'), 'working');
  assert.equal(chat('streaming', [{}]), 'waiting');
  assert.equal(chat('error'), 'error');
  assert.deepEqual(pageContext(['session:state'], 'working').session, { state: 'working' });
  assert.equal(pageContext([], 'working').session, undefined);
});

test('the settings row: off, on, asking for more, blocked', () => {
  const plugin = (approvedPermissions?: string[], blocked?: string) =>
    ({
      extensions: {
        requirements: {},
        pages: blocked ? [] : [{ point: 'ui.backdrop', id: 'a', entry: './a.js', permissions: ['session:state'] }],
        warnings: [],
        blocked,
      },
      approvedPermissions,
    }) as unknown as PluginRecord;
  assert.equal(extensionsView({} as PluginRecord), null);
  assert.equal(extensionsView(plugin())?.isOn, false);
  assert.equal(extensionsView(plugin(['session:state']))?.isOn, true);
  const more = extensionsView(plugin([]));
  assert.equal(more?.isOn, false);
  assert.match(more?.notes[0] ?? '', /asks for more/);
  const blocked = extensionsView(plugin(undefined, 'Why.'));
  assert.equal(blocked?.canToggle, false);
  assert.match(blocked?.notes[0] ?? '', /Why\./);
});

test('setPluginExtensions is parsed strictly', () => {
  const type = 'setPluginExtensions';
  assert.deepEqual(parseViewToHost({ type, pluginId: 'p', approved: null }), { type, pluginId: 'p', approved: null });
  assert.deepEqual(parseViewToHost({ type, pluginId: 'p', approved: ['a'] }), { type, pluginId: 'p', approved: ['a'] });
  for (const bad of [{ type, approved: null }, { type, pluginId: 'p' }, { type, pluginId: 'p', approved: [1] }]) assert.equal(parseViewToHost(bad), null);
});
