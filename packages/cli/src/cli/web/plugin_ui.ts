// The pages of the plugins (main port only). Each runs in an iframe with
// `sandbox="allow-scripts"`: no origin of its own, so no access to the app's
// page, cookies or storage. The Content-Security-Policy closes what a sandbox
// leaves open, since this port has no authentication: a page can load its own
// plugin's files and the libraries we supply, and nothing else.

import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import * as path from 'node:path';
import type { Hono } from 'hono';
import type { PluginPage } from 'webview-ui/bridge';
import { pluginFileRequest, type PluginFileError } from '../../plugins/extension_files.js';
import { extensionsActive } from '../../plugins/extensions.js';
import { pluginAbsoluteRoot } from '../../plugins/loader.js';
import { loadPlugins } from '../../store/json.js';
import { CANVAS_BASE } from './canvas_page.js';
import type { PluginRecord } from '../../types.js';

const BASE = '/plugin-ui';
const RUNTIME = `${BASE}/_runtime`;

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** The names the browser may know this server by, as CSP sources need one (a
 *  page without an origin has no usable 'self'). Anything odd is dropped: it
 *  would end up inside the header. */
function hosts(headers: Headers): string[] {
  const names = [headers.get('host'), headers.get('x-forwarded-host')];
  return [...new Set(names.filter((h): h is string => !!h && /^[A-Za-z0-9.\-_]+(:\d+)?$/.test(h)))];
}

const under = (headers: Headers, dir: string) => hosts(headers).map((h) => `${h}${dir}/`).join(' ');

/** For the app's own page: its frames may show plugin pages and canvases only.
 *  Without it a page could navigate its own frame to an API route. */
export function appPageCsp(headers: Headers): string {
  return `frame-src ${[BASE, CANVAS_BASE].map((dir) => under(headers, dir)).join(' ').trim() || "'none'"}`;
}

export function pluginPageCsp(headers: Headers, pluginId: string, nonce: string): string {
  const files = under(headers, `${BASE}/${pluginId}/files`);
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src 'nonce-${nonce}' ${under(headers, RUNTIME)} ${files}`,
    `style-src 'unsafe-inline' ${files}`,
    `img-src data: blob: ${files}`,
    `font-src data: ${files}`,
    `connect-src ${files}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

const REACT_IMPORTS = {
  react: `${RUNTIME}/react.js`,
  'react/jsx-runtime': `${RUNTIME}/react-jsx-runtime.js`,
  'react-dom': `${RUNTIME}/react-dom.js`,
  '@caretaker/ui': `${RUNTIME}/ui.js`,
};

/** What a page needs to look like the rest: caretaker's colours and font. */
const THEME = `:root{
--caretaker-text:#cbd5e1;--caretaker-muted:#94a3b8;--caretaker-accent:oklch(0.78 0.16 200);
--caretaker-button:oklch(0.55 0.22 250);--caretaker-danger:#f87171;
--caretaker-surface:oklch(0.24 0.03 240 / 0.55);--caretaker-border:oklch(1 0 0 / 0.12)}
:root[data-theme=light]{
--caretaker-text:#1f2937;--caretaker-muted:#5b6675;--caretaker-accent:#0b7285;
--caretaker-button:oklch(0.55 0.22 250);--caretaker-danger:#c92a2a;
--caretaker-surface:oklch(0.98 0.01 240 / 0.7);--caretaker-border:oklch(0 0 0 / 0.12)}
body{color:var(--caretaker-text);font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
`;

function pageHtml(entry: string, withReact: boolean, scrolls: boolean, nonce: string): string {
  const imports = JSON.stringify({ imports: withReact ? REACT_IMPORTS : {} });
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="caretaker-entry" content="${entry.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">
<style>${THEME}html,body,#root{margin:0;height:100%;overflow:hidden;background:transparent}${scrolls ? '#root{overflow:auto}' : ''}</style>
<script type="importmap" nonce="${nonce}">${imports}</script>
<script type="module" src="${RUNTIME}/${withReact ? 'boot-react' : 'boot'}.js"></script>
</head>
<body><div id="root"></div></body>
</html>`;
}

async function activePlugin(id: string): Promise<PluginRecord | null> {
  const plugin = (await loadPlugins()).plugins.find((p) => p.id === id);
  return plugin && extensionsActive(plugin) ? plugin : null;
}

/** The pages the user turned on. `v` changes with every sync of the source, so
 *  an updated plugin is loaded again. */
export async function listPluginPages(): Promise<PluginPage[]> {
  const { plugins, sources } = await loadPlugins();
  return plugins.filter(extensionsActive).flatMap((plugin) => {
    const synced = sources.find((s) => s.id === plugin.sourceId)?.lastFetchedAt ?? '';
    return plugin.extensions!.pages.map((page) => ({
      point: page.point,
      key: `${plugin.id}/${page.id}`,
      plugin: plugin.name,
      label: page.label,
      ...(page.height ? { height: page.height } : {}),
      src: `${BASE}/${plugin.id}/page/${page.id}?v=${encodeURIComponent(synced)}`,
      permissions: page.permissions,
      selects: plugin.extensions!.selects
        .filter((select) => select.page === page.id)
        .map(({ id, label }) => ({ id, label, key: `${plugin.id}/${id}` })),
    }));
  });
}

/** A file of the plugin a page may load, or null. Hidden files (`.git`, `.env`)
 *  and unknown types are never served, and links may not lead outside. */
async function readPluginFile(root: string, rel: string): Promise<{ body: Uint8Array<ArrayBuffer>; type: string } | null> {
  const type = MIME[path.extname(rel).toLowerCase()];
  if (!type || rel.includes('\0') || rel.split(/[\\/]/).some((s) => !s || s.startsWith('.'))) return null;
  try {
    const realRoot = await realpath(root);
    const file = await realpath(path.join(realRoot, rel));
    if (!file.startsWith(realRoot + path.sep)) return null;
    return { body: new Uint8Array(await readFile(file)), type };
  } catch {
    return null;
  }
}

export function registerPluginUi(app: Hono, runtimeDir: string): void {
  const file = (found: Awaited<ReturnType<typeof readPluginFile>>) =>
    found
      ? new Response(found.body, {
          headers: {
            'content-type': found.type,
            // Module scripts are fetched with CORS, and the page's origin is "null".
            'access-control-allow-origin': '*',
            'cache-control': 'no-cache',
            'x-content-type-options': 'nosniff',
            // Opened on its own, an SVG or a page must not run on our origin.
            'content-security-policy': 'sandbox',
          },
        })
      : new Response('Not found', { status: 404 });

  const rest = (url: string, prefix: string): string => {
    try {
      return decodeURIComponent(new URL(url).pathname.slice(prefix.length));
    } catch {
      return '';
    }
  };

  app.get(`${RUNTIME}/*`, async (c) => file(await readPluginFile(runtimeDir, rest(c.req.url, `${RUNTIME}/`))));

  app.get(`${BASE}/:plugin/files/*`, async (c) => {
    const id = c.req.param('plugin');
    const root = (await activePlugin(id)) && (await pluginAbsoluteRoot(id));
    return file(root ? await readPluginFile(root, rest(c.req.url, `${BASE}/${id}/files/`)) : null);
  });

  // The app asks this for a page, which cannot reach it: its CSP allows no
  // connection but to its own files, and the origin guard refuses its origin.
  app.post(`${BASE}/:plugin/page/:page/files`, async (c) => {
    const { plugin: id, page: pageId } = c.req.param();
    const page = (await activePlugin(id))?.extensions!.pages.find((p) => p.id === pageId);
    if (!page) return c.json({ code: 'denied', error: 'This page is not turned on.' }, 404);
    try {
      const request = (await c.req.json().catch(() => null)) ?? {};
      return c.json({ result: await pluginFileRequest(page.permissions, request) });
    } catch (err) {
      const { code, message } = err as PluginFileError;
      return c.json({ code, error: message }, code === 'denied' ? 403 : code === 'changed' ? 409 : 400);
    }
  });

  app.get(`${BASE}/:plugin/page/:page`, async (c) => {
    const { plugin: id, page: pageId } = c.req.param();
    const plugin = await activePlugin(id);
    const page = plugin?.extensions!.pages.find((p) => p.id === pageId);
    if (!plugin || !page) return c.text('Not found', 404);
    const nonce = randomBytes(16).toString('base64');
    c.header('Content-Security-Policy', pluginPageCsp(c.req.raw.headers, id, nonce));
    c.header('Cache-Control', 'no-store');
    const entry = `${BASE}/${id}/files/${page.entry.slice(2).split('/').map(encodeURIComponent).join('/')}`;
    return c.html(pageHtml(entry, 'react' in plugin.extensions!.requirements, page.point !== 'ui.backdrop', nonce));
  });
}
