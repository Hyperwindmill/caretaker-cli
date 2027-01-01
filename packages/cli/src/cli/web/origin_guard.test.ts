import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { guardWebFetch, originRefusal, parseAllowedHosts, upgradeRefusal } from './origin_guard.js';

const passes = (facts: Parameters<typeof originRefusal>[0], allowed?: string[]) =>
  assert.equal(originRefusal(facts, allowed), null, JSON.stringify(facts));
const refused = (facts: Parameters<typeof originRefusal>[0], allowed?: string[]) =>
  assert.notEqual(originRefusal(facts, allowed), null, JSON.stringify(facts));

describe('originRefusal', () => {
  test('the GUI on its own address passes', () => {
    for (const host of ['127.0.0.1:3000', 'localhost:3000', '[::1]:3000', '192.168.1.5:3000', 'mybox:3000', 'mybox.local:3000']) {
      passes({ host, origin: `http://${host}` });
      passes({ host });
    }
    passes({ host: 'localhost', origin: 'http://localhost' });
    passes({ host: 'localhost:80', origin: 'http://localhost' });
  });

  test('another site, another port and an opaque origin are refused', () => {
    const host = '127.0.0.1:3000';
    for (const origin of ['https://evil.com', 'http://evil.com:3000', 'http://127.0.0.1:8080', 'http://localhost:3000', 'null', 'file://']) {
      refused({ host, origin });
    }
    refused({ host, origin: 'https://evil.com', secFetchSite: 'cross-site' });
    refused({ host: 'localhost:3000', origin: 'http://localhost:5173', secFetchSite: 'same-site' });
  });

  test('a rebound public name is refused over http, with or without Origin', () => {
    refused({ host: 'evil.com:3000', origin: 'http://evil.com:3000' });
    refused({ host: 'evil.com:3000' });
    refused({ host: 'evil.com:3000', origin: 'http://evil.com:3000', forwardedHost: '127.0.0.1:3000' });
    refused({ host: '127.0.0.1.evil.com:3000' });
    refused({ host: undefined });
    refused({ host: 'localhost@evil.com' });
  });

  test('an https reverse proxy passes with no configuration', () => {
    // Host preserved (Caddy, Traefik, nginx with proxy_set_header Host).
    passes({ host: 'care.example.com', origin: 'https://care.example.com' });
    passes({ host: 'care.example.com', secFetchSite: 'same-origin' });
    // Host rewritten to the upstream.
    passes({ host: '127.0.0.1:3000', origin: 'https://care.example.com', secFetchSite: 'same-origin' });
    passes({ host: '127.0.0.1:3000', origin: 'https://care.example.com', forwardedHost: 'care.example.com' });
    refused({ host: '127.0.0.1:3000', origin: 'https://care.example.com' });
  });

  test('--allowed-host lets a name in, and only that one', () => {
    const allowed = ['Care.example.com'];
    passes({ host: 'care.example.com:3000' }, allowed);
    passes({ host: 'care.example.com:3000', origin: 'http://care.example.com:3000' }, allowed);
    passes({ host: '127.0.0.1:3000', origin: 'https://care.example.com' }, allowed);
    refused({ host: '127.0.0.1:3000', origin: 'https://evil.com' }, allowed);
    refused({ host: 'x.care.example.com' }, allowed);
  });
});

test('parseAllowedHosts joins the flag and the environment, and takes a pasted address', () => {
  assert.deepEqual(parseAllowedHosts(['a.example.com'], 'B.example.com, c.example.com'), ['a.example.com', 'b.example.com', 'c.example.com']);
  assert.deepEqual(parseAllowedHosts(undefined, 'http://care.example.com:3000/'), ['care.example.com']);
  assert.deepEqual(parseAllowedHosts(undefined, ''), []);
});

test('guardWebFetch answers 403 without calling the app; upgradeRefusal agrees', async () => {
  let calls = 0;
  const fetch = guardWebFetch(() => {
    calls++;
    return new Response('ok');
  });
  const post = (origin?: string) =>
    fetch(
      new Request('http://127.0.0.1:3000/api/projects', {
        method: 'POST',
        headers: { host: '127.0.0.1:3000', ...(origin ? { origin } : {}) },
      }),
    );
  assert.equal((await post('https://evil.com')).status, 403);
  assert.equal(calls, 0);
  assert.equal((await post('http://127.0.0.1:3000')).status, 200);
  assert.equal((await post()).status, 200);

  assert.notEqual(upgradeRefusal({ host: '127.0.0.1:3000', origin: 'https://evil.com' }), null);
  assert.equal(upgradeRefusal({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' }), null);
});

test('the files of the home screen icon pass without a browser’s headers, and nothing else does', async () => {
  const fetch = guardWebFetch(() => new Response('ok'));
  const status = async (path: string, method = 'GET') =>
    (await fetch(new Request(`http://pc.example.ts.net${path}`, { method, headers: { host: 'pc.example.ts.net' } }))).status;
  const pwa = new URL('../../../../webview-ui/src/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('pwa/manifest.webmanifest', pwa), 'utf-8'));
  const page = await readFile(new URL('index.html', pwa), 'utf-8');
  const linked = [...page.matchAll(/<link rel="(?:manifest|icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(linked.length, 3);
  for (const path of [...linked, ...manifest.icons.map((i: { src: string }) => i.src)]) assert.equal(await status(path), 200, path);
  for (const path of ['/', '/api/projects', '/sw.js', '/icon-192.png/../api/projects']) assert.equal(await status(path), 403, path);
  assert.equal(await status('/icon-192.png', 'POST'), 403);
});
