import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogWindow,
  __setWindowsForTesting,
  parseWindows,
  parseReasoningOptions,
} from './model_limits.js';

test('parseWindows keeps the windows by provider, with the host of its API', () => {
  const map = parseWindows({
    zai: { api: 'https://api.z.ai/v4', models: { glm: { limit: { context: 200_000 } }, incomplete: {} } },
    openai: { models: { 'gpt-4o': { limit: { context: 128_000 } } } },
    empty: { models: {} },
  });
  assert.deepEqual([...map.keys()], ['zai', 'openai']);
  assert.equal(map.get('zai')?.host, 'api.z.ai');
  assert.deepEqual([...map.get('zai')!.windows], [['glm', 200_000]]);
});

test('catalogWindow: the provider first, then its host, then what most say', async () => {
  __setWindowsForTesting(
    { small: { glm: 32_768 }, a: { glm: 1_000_000, tie: 100 }, b: { glm: 1_000_000, tie: 50 } },
    { small: 'small.test' },
  );
  assert.equal(await catalogWindow('glm', { provider: 'small' }), 32_768);
  assert.equal(await catalogWindow('glm', { endpoint: 'https://small.test/v1' }), 32_768);
  assert.equal(await catalogWindow('glm', { endpoint: 'https://other.test/v1' }), 1_000_000);
  assert.equal(await catalogWindow('glm'), 1_000_000);
  assert.equal(await catalogWindow('tie'), 50);
  assert.equal(await catalogWindow('nobody'), null);
});

test('parseReasoningOptions keeps the options by provider and model', () => {
  const options = [{ type: 'effort', values: ['low'] }];
  const map = parseReasoningOptions({ openai: { models: { a: { reasoning_options: options }, b: {} } } });
  assert.deepEqual([...map], [['openai/a', options]]);
});
