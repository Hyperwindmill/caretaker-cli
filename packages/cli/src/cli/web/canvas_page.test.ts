import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  createCanvas,
  readCanvas,
  sessionCanvases,
  type CanvasSummary,
} from '../../canvas/store.js';
import { CANVAS_POLICY } from '../../canvas/tools.js';
import { ConfirmGateState, type ConfirmDecision } from '../../harness/index.js';
import type { AgentConfig } from '../../types.js';
import { attachmentHeader, canvasDocument, registerCanvases } from './canvas_page.js';
import { canvasGroup, ownToolsTurn } from './own_tools.js';
import { registerTaskBridge, setTaskBridgeUrl } from './mcp_bridge.js';

const previousHome = process.env.CARETAKER_HOME;
let home: string;
let server: ReturnType<typeof serve>;
const app = new Hono();
registerCanvases(app);
registerTaskBridge(app);

before(() => {
  home = mkdtempSync(path.join(tmpdir(), 'canvas-page-'));
  process.env.CARETAKER_HOME = home;
  server = serve({ fetch: app.fetch, port: 0 });
  setTaskBridgeUrl(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/mcp/task`);
});
after(() => {
  server.close();
  if (previousHome === undefined) delete process.env.CARETAKER_HOME;
  else process.env.CARETAKER_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const make = (over = {}) =>
  createCanvas({
    name: 'Plan',
    format: 'markdown',
    content: '# T\n\n- [x] a',
    sessionId: 's',
    ...over,
  });
const send = (url: string, method: string, body?: unknown) =>
  app.request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

test('the page has no origin and no network, and only the printed one may open a dialog', async () => {
  const { id } = await make();
  const res = await app.request(`/canvas/${id}?r=1`);
  const csp = res.headers.get('content-security-policy')!;
  assert.match(csp, /^sandbox allow-scripts; default-src 'none';/);
  assert.doesNotMatch(csp, /https?:|\*|allow-same-origin|connect-src|frame-src/);
  assert.match(await res.text(), /<h1>T<\/h1>[^]*<input checked="" disabled="" type="checkbox"> a/);
  assert.match(
    (await app.request(`/canvas/${id}?print`)).headers.get('content-security-policy')!,
    /^sandbox allow-scripts allow-modals;/,
  );
  for (const bad of ['c-000000000000', '..%2Fagents', 'x'])
    assert.equal((await app.request(`/canvas/${bad}`)).status, 404);
});

test('exports: a page of its own that stays offline, and the Markdown source', async () => {
  const { id } = await make({ name: 'Più: "veloce" / piano' });
  const page = await app.request(`/canvas/${id}/export?as=page`);
  assert.match(
    await page.text(),
    /<meta http-equiv="Content-Security-Policy" content="default-src 'none'/,
  );
  assert.equal(
    page.headers.get('content-disposition'),
    `attachment; filename="Piu veloce piano.html"; filename*=UTF-8''Pi%C3%B9%20veloce%20piano.html`,
  );
  const source = await app.request(`/canvas/${id}/export?as=source`);
  assert.equal(await source.text(), '# T\n\n- [x] a');
  assert.equal(
    attachmentHeader('計画', 'md'),
    `attachment; filename="canvas.md"; filename*=UTF-8''%E8%A8%88%E7%94%BB.md`,
  );
});

test('on paper: margins of its own, and backgrounds kept', () => {
  for (const mode of ['app', 'file'] as const) {
    const page = canvasDocument(
      { name: 'x', format: 'html', content: '<style>*{margin:0}</style>' },
      mode,
    );
    assert.match(page, /@page\{margin:16mm 15mm\}\n@media print\{[^}]*print-color-adjust:exact/);
  }
});

test('a canvas follows the theme of the app; a file is light', () => {
  const canvas = { name: 'x', format: 'html' as const, content: '' };
  assert.match(canvasDocument(canvas, 'app'), /<html data-theme="dark">/);
  assert.match(canvasDocument(canvas, 'app', 'light'), /<html>/);
  assert.match(canvasDocument(canvas, 'file', 'dark'), /<html>/);
});

test('the name cannot break out of the title', () => {
  assert.match(
    canvasDocument({ name: '</title><script>x', format: 'html', content: '<p>c' }, 'app'),
    /<title>&lt;\/title>&lt;script>x<\/title>/,
  );
});

test('what the user does with a canvas', async () => {
  const { id } = await make({ sessionId: 'user' });
  assert.equal((await send(`/api/canvases/${id}`, 'PATCH', { name: '  ' })).status, 400);
  assert.equal((await send(`/api/canvases/${id}`, 'PATCH', { saved: 'yes' })).status, 400);
  assert.equal((await send('/api/canvases/c-000000000000', 'PATCH', {})).status, 404);
  const saved = (await (
    await send(`/api/canvases/${id}`, 'PATCH', { name: 'Mine', saved: true })
  ).json()) as CanvasSummary;
  assert.deepEqual([saved.name, saved.saved, 'content' in saved], ['Mine', true, false]);
  const copy = (await (
    await send(`/api/canvases/${id}/copy`, 'POST', { name: 'Mine 2' })
  ).json()) as CanvasSummary;
  assert.equal(copy.sessionId, null);
  assert.equal((await send(`/api/canvases/${copy.id}`, 'PATCH', { saved: false })).status, 409);
  assert.deepEqual(
    ((await (await app.request('/api/canvases')).json()) as CanvasSummary[])
      .map((c) => c.name)
      .sort(),
    ['Mine', 'Mine 2'],
  );
  assert.equal((await send(`/api/canvases/${copy.id}`, 'DELETE')).status, 204);
  assert.equal((await send(`/api/canvases/${copy.id}`, 'DELETE')).status, 404);
});

const steps = [{ id: '1', title: 'One', status: 'done' as const }];

test('the user approves a plan once, for the version on screen; the page has its phases', async () => {
  const { id } = await make({ kind: 'plan', steps, approval: 'waiting' });
  const approve = (body: unknown) => send(`/api/canvases/${id}/answer`, 'POST', body);
  for (const body of [{ answer: 'given' }, { answer: 'given', revision: 2 }])
    assert.equal((await approve(body)).status, 409);
  assert.equal((await approve({ revision: 1 })).status, 400);
  const plan = (await (await approve({ revision: 1, answer: 'given' })).json()) as CanvasSummary;
  assert.equal(plan.approval, 'given');
  assert.equal((await approve({ revision: 1, answer: 'discarded' })).status, 409);
  assert.match(
    await (await app.request(`/canvas/${id}?print`)).text(),
    /<h1>T<\/h1>[^]*<strong>One<\/strong>/,
  );
});

test('a checklist is neither saved nor copied', async () => {
  const { id } = await make({ kind: 'checklist', content: '', steps });
  assert.equal((await send(`/api/canvases/${id}`, 'PATCH', { saved: true })).status, 409);
  assert.equal((await send(`/api/canvases/${id}/copy`, 'POST')).status, 409);
  assert.equal((await send(`/api/canvases/${id}`, 'PATCH', { name: 'Mine' })).status, 200);
});

const agent = (allowedTools: string[], confirmTools: string[] = []) =>
  ({ id: 'a1', allowedTools, confirmTools }) as unknown as AgentConfig;
const never = () => Promise.reject(new Error('asked'));

test('off means no tools, for any kind of agent', () => {
  for (const provider of ['openai', 'acp', 'claude-code'] as const) {
    assert.deepEqual(
      ownToolsTurn(
        canvasGroup('s'),
        agent([]),
        provider as never,
        's',
        new ConfirmGateState(provider, []),
        never,
      ),
      { tools: [], servers: {}, approved: [] },
    );
  }
  const native = ownToolsTurn(
    canvasGroup('s'),
    agent([CANVAS_POLICY]),
    'openai' as never,
    's',
    new ConfirmGateState('openai', []),
    never,
  );
  assert.equal(native.tools.length, 13);
  assert.deepEqual(native.servers, {});
});

test('an ACP agent makes a canvas through the bridge, and "ask" is asked here', async () => {
  const gate = new ConfirmGateState('acp', []);
  const answers: ConfirmDecision[] = ['reject', 'always'];
  const asked: string[] = [];
  const extras = ownToolsTurn(
    canvasGroup('acp-1'),
    agent([CANVAS_POLICY], [CANVAS_POLICY]),
    'acp',
    'acp-1',
    gate,
    async (_id, name) => {
      asked.push(name);
      return answers.shift()!;
    },
  );
  assert.ok(extras.approved.includes('mcp__caretaker-canvas__canvas_create'));
  const { url, headers } = extras.servers['caretaker-canvas']!;
  const mcp = new Client({ name: 'test', version: '0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  assert.deepEqual(
    (await mcp.listTools()).tools.map((t) => t.name),
    [
      'canvas_create',
      'canvas_update',
      'canvas_read',
      'canvas_open',
      'canvas_close',
      'canvas_rename',
      'plan_create',
      'plan_update',
      'plan_discard',
      'plan_set_phase',
      'checklist_create',
      'checklist_update',
      'checklist_set_item',
    ],
  );
  const create = async () => {
    const res = await mcp.callTool({
      name: 'canvas_create',
      arguments: { name: 'N', format: 'html', content: '<p>x</p>' },
    });
    return (res.content as { text: string }[])[0]!.text;
  };
  assert.match(await create(), /rejected by user/);
  assert.deepEqual(await sessionCanvases('acp-1'), []);
  await create();
  const id = /c-[0-9a-f]+/.exec(await create())![0];
  assert.equal((await readCanvas(id))!.sessionId, 'acp-1');
  assert.deepEqual(
    asked,
    ['mcp__canvas__canvas_create', 'mcp__canvas__canvas_create'],
    '"always" ends the questions',
  );

  // The next turn no longer asks: the same token serves the new policy.
  ownToolsTurn(canvasGroup('acp-1'), agent([CANVAS_POLICY]), 'acp', 'acp-1', gate, never);
  await create();
  await mcp.close();
});
