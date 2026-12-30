import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_URLS, kindOf, typeOf, type ProviderKind } from './provider_kind.js';

test('every kind with an address of its own is recognised once saved', () => {
  for (const [kind, endpoint] of Object.entries(DEFAULT_URLS)) {
    assert.equal(kindOf({ type: typeOf(kind as ProviderKind), endpoint }), kind);
  }
});

test('Grok is told by its address, whatever the version or the old host', () => {
  const kind = (endpoint: string) => kindOf({ type: 'openai-responses', endpoint });
  assert.equal(kind('https://api.grok.com/v1'), 'grok');
  assert.equal(kind('https://api.x.ai/v1/'), 'grok');
  assert.equal(kind('https://notx.ai'), 'openai-responses');
  assert.equal(kind('https://proxy.example/x.ai'), 'openai-responses');
  assert.equal(kindOf({ endpoint: 'https://api.x.ai/v1' }), 'openai');
});
