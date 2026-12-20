import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openApiDocument } from './openapi.js';

// The document itself (refs, summaries, parameters, isDocumentedRoute) is tested in
// packages/protocol, where it lives. What only this package can check is that it names no
// route the server does not have.
const doc = openApiDocument('1.2.3') as any;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const operations = Object.entries(doc.paths).flatMap(([path, item]: [string, any]) =>
  METHODS.filter((m) => item[m]).map((m) => ({ path, method: m })),
);

// The document is hand-written: this is what keeps it from naming a route the
// server does not have. server.ts registers its routes inline, so the check
// reads the source rather than booting a server.
test('every documented operation is a route registered in server.ts', () => {
  const source = readFileSync(new URL('./server.ts', import.meta.url), 'utf8');
  assert.ok(operations.length > 0);
  for (const { path, method } of operations) {
    const route = path.replace(/\{(\w+)\}/g, ':$1');
    assert.ok(source.includes(`app.${method}('${route}'`), `${method.toUpperCase()} ${path} is not registered`);
  }
});
