import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSetupPage, setupStep } from './setup_step.js';

test('setupStep asks for a provider, then for an agent that uses one', () => {
  const p = [{ name: 'p' }];
  assert.deepEqual(setupStep([], []), { step: 'provider' });
  assert.deepEqual(setupStep([], [{ name: 'a', provider: 'gone' }]), { step: 'provider' });
  assert.deepEqual(setupStep(p, []), { step: 'agent' });
  assert.deepEqual(setupStep(p, [{ name: 'a', provider: 'gone' }]), { step: 'agent' });
  assert.deepEqual(
    setupStep(p, [{ name: 'a', provider: 'gone' }, { name: 'b', provider: 'p' }]),
    { step: 'ready', agent: 'b' },
  );
});

test('isSetupPage reads the query', () => {
  assert.equal(isSetupPage('?setup'), true);
  assert.equal(isSetupPage(''), false);
});
