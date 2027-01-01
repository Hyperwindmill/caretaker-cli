import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliverToolCall, gateFrameMessage, listenToFrame, pageContext, pluginSections, readPageMessage, sessionStateOf, takeToolCalls } from './plugin_frames.js';
import { extensionsView } from './plugin_extensions.js';
import type { PluginPage } from './bridge.js';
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
  const now = { state: 'working' as const, options: {}, choices: {}, files: 0, language: 'it', theme: 'light' as const, panel: false };
  assert.deepEqual(pageContext({ permissions: ['session:state'], key: 'p/a' }, now).session, { state: 'working' });
  assert.equal(pageContext({ permissions: [], key: 'p/a' }, now).session, undefined);
  assert.equal(pageContext({ permissions: [], key: 'p/a' }, now).theme, 'light');
});

test('a page hears the choices of its plugin\'s menus; one that is gone falls back to the first option', () => {
  const page = { permissions: [], key: 'p/scene' };
  const options = { 'p/who': [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], 'q/other': [{ value: 'z', label: 'Z' }] };
  const choices = (chosen: Record<string, string>, given: typeof options | {} = options) =>
    pageContext(page, { state: 'idle', options: given, choices: chosen, files: 0, language: 'en', theme: 'dark', panel: false }).choices;
  assert.deepEqual(choices({ 'p/who': 'b', 'q/who': 'x' }), { who: 'b' });
  assert.deepEqual(choices({ 'p/who': 'gone' }), { who: 'a' });
  assert.deepEqual(choices({ 'p/who': 'b' }, {}), {});
});

test('the panel has a section for each plugin with something to show, and one for each further page', () => {
  const page = (key: string, more: Partial<PluginPage> = {}): PluginPage => ({ point: 'ui.backdrop', key, plugin: key.split('/')[0]!, src: '', permissions: [], selects: [], ...more });
  const who = { id: 'who', label: 'Companion', key: 'p/who' };
  const pages = [page('p/scene', { selects: [who] }), page('q/edit', { point: 'ui.view', label: 'Edit' })];
  const options = { 'p/who': [{ value: 'a', label: 'A' }] };
  const seen = (...args: Parameters<typeof pluginSections>) => pluginSections(...args).map((s) => [s.id, s.title, s.selects.length, s.speaks, s.panel?.key]);
  assert.deepEqual(seen(pages, {}, {}), []);
  assert.deepEqual(seen(pages, options, { 'p/scene': 'Be calm.' }), [['p', 'Companion', 1, true, undefined]]);
  assert.deepEqual(seen([...pages, page('p/box', { point: 'ui.panel', label: 'Owl' }), page('p/two', { point: 'ui.panel', label: 'Two' })], options, {}), [
    ['p', 'Owl', 1, false, 'p/box'],
    ['p/two', 'Two', 0, false, 'p/two'],
  ]);
  assert.deepEqual(seen(pages, {}, { 'q/edit': 'x' }), [['q', 'q', 0, true, undefined]]);
});

test('what a page says is checked', () => {
  const say = (msg: object) => readPageMessage({ caretaker: 1, ...msg });
  assert.equal(readPageMessage({ type: 'ready' }), null);
  assert.equal(say({ type: 'toString' }), null);
  assert.equal(say({ type: 'instructions', text: 1 }), null);
  assert.deepEqual(say({ type: 'options', select: 's', options: [{ value: 'a', label: 'A', more: 1 }, { value: 2 }, null] }), {
    type: 'options',
    select: 's',
    options: [{ value: 'a', label: 'A' }],
  });
  assert.deepEqual(say({ type: 'files', id: 1, request: { op: 'list' } }), { type: 'files', id: 1, request: { op: 'list' } });
});

test("a tool call reaches the plugin's pages that are loaded, and no other plugin's", () => {
  const heard: unknown[] = [];
  const take = (key: string) => takeToolCalls(key, ({ tool, args }) => heard.push([key, tool, args]));
  const stops = [take('p/avatar'), take('p/card'), take('q/avatar')];
  deliverToolCall('p/avatar', 'pose', { pose: 'plan' });
  assert.deepEqual(heard.splice(0), [
    ['p/avatar', 'pose', { pose: 'plan' }],
    ['p/card', 'pose', { pose: 'plan' }],
  ]);
  stops[0]!();
  deliverToolCall('p/avatar', 'pose', {});
  assert.deepEqual(heard.splice(0), [['p/card', 'pose', {}]]);
  stops.forEach((stop) => stop());
  deliverToolCall('p/avatar', 'pose', {});
  assert.deepEqual(heard, []);
});

test('the settings row says in words what is approved', () => {
  const view = extensionsView({
    extensions: {
      requirements: {},
      pages: [{ point: 'ui.view', id: 'e', entry: './e.js', label: 'Companions', permissions: [] }],
      selects: [{ id: 'who', label: 'Companion', page: 'e' }],
      tools: [{ id: 'pose', description: 'd', parameters: {}, page: 'e' }],
      permissions: ['read:~/a', 'read:~/b', 'write:~/b', 'agent:tool'],
      warnings: [],
    },
  } as unknown as PluginRecord);
  assert.deepEqual(view?.adds, ['the page "Companions" in the menu', 'the menu "Companion" in the chat\'s panel']);
  assert.deepEqual(view?.can, ['Read ~/a and what is in it', 'Read, change and delete ~/b and what is in it', 'Give agents these tools: pose']);
});

test('the settings row: off, on, asking for more, blocked', () => {
  const plugin = (approvedPermissions?: string[], blocked?: string) =>
    ({
      extensions: {
        requirements: {},
        pages: blocked ? [] : [{ point: 'ui.backdrop', id: 'a', entry: './a.js', permissions: ['session:state'] }],
        permissions: ['session:state'],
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

test('a turn carries the instructions of the pages; a choice is parsed strictly', () => {
  const pluginInstructions = [{ page: 'p/a', text: 'Hoot.' }];
  assert.deepEqual(parseViewToHost({ type: 'start', prompt: 'x', pluginInstructions }), { type: 'start', prompt: 'x', pluginInstructions });
  assert.equal(parseViewToHost({ type: 'start', prompt: 'x', pluginInstructions: [{ page: 'p/a' }] }), null);
  assert.deepEqual(parseViewToHost({ type: 'setPluginChoice', key: 'p/who', value: 'a' }), { type: 'setPluginChoice', key: 'p/who', value: 'a' });
  assert.equal(parseViewToHost({ type: 'setPluginChoice', key: 'p/who' }), null);
});
