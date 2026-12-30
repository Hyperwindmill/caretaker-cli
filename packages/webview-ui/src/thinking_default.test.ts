import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';

import { loadThinkingFromBrowser, loadThinkingFromServer, rememberThinking, thinkingOpenByDefault } from './thinking_default.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as any).localStorage;
});

test('on the web the last toggle is the default and is saved on the server once per change', () => {
  const saved: unknown[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    saved.push(JSON.parse(String(init.body)));
    return new Response();
  }) as typeof fetch;

  loadThinkingFromServer(undefined);
  assert.equal(thinkingOpenByDefault(), true);
  rememberThinking(false);
  rememberThinking(false);
  assert.equal(thinkingOpenByDefault(), false);
  rememberThinking(true);
  assert.equal(thinkingOpenByDefault(), true);
  assert.deepEqual(saved, [{ thinkingOpen: false }, { thinkingOpen: true }]);

  loadThinkingFromServer(false);
  assert.equal(thinkingOpenByDefault(), false);
});

test('without a server the default is kept in localStorage, and a missing storage is harmless', () => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  });
  loadThinkingFromBrowser();
  assert.equal(thinkingOpenByDefault(), true);
  rememberThinking(false);
  loadThinkingFromBrowser();
  assert.equal(thinkingOpenByDefault(), false);

  delete (globalThis as any).localStorage;
  rememberThinking(true);
  assert.equal(thinkingOpenByDefault(), true);
});
