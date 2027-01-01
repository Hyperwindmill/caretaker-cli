// The page of a canvas (main port only) and what the GUI does with canvases.
// The content is an agent's, scripts included, and this port has no
// authentication: the page runs in an iframe with `sandbox="allow-scripts"`, so
// without an origin, and its Content-Security-Policy allows no request at all.
// The app page's `frame-src` keeps the frame from navigating elsewhere.

import type { Hono } from 'hono';
import { marked } from 'marked';
import { canvasSource } from '../../canvas/steps.js';
import {
  answerPlan,
  changeCanvas,
  cleanName,
  copyCanvas,
  deleteCanvas,
  readCanvas,
  savedCanvases,
  summaryOf,
  type Canvas,
} from '../../canvas/store.js';

export const CANVAS_BASE = '/canvas';

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// On paper this takes the place of the sizes and spaces above. The margins are
// the page's own, so they do not depend on the print dialog nor on a reset in
// the content; backgrounds are kept because the desktop app's dialog has no
// option for them, and a page that counts on them came out unreadable.
const PRINT = `@page{margin:16mm 15mm}
@media print{*,::before,::after{print-color-adjust:exact}
body{padding:0;max-width:none;font-size:10.5pt;line-height:1.5}
h1{font-size:20pt;margin:0 0 8pt}h2{font-size:14pt;margin:18pt 0 6pt}h3{font-size:11.5pt;margin:14pt 0 4pt}h4,h5,h6{font-size:10.5pt;margin:12pt 0 4pt}
p,ul,ol,dl,table,pre,blockquote,details,figure{margin-bottom:9pt}li{margin:2.5pt 0}
code,pre,kbd,small,caption,figcaption,th{font-size:9pt}pre{padding:8pt 10pt;white-space:pre-wrap}blockquote{padding:8pt 11pt}th,td{padding:4.5pt 9pt 4.5pt 0}hr{margin:16pt 0}
h1,h2,h3,h4,h5,h6{break-after:avoid}tr,li,pre,blockquote,figure,img,svg{break-inside:avoid}p,li{orphans:3;widows:3}
details::details-content{content-visibility:visible;height:auto}}`;

const STYLE = `:root{color-scheme:light;--text:#1f2937;--muted:#5b6675;--bg:#fff;--panel:#f4f6f9;--line:#d9dee6;--accent:#0b7285;--ok:#2b8a3e;--warn:#a65300;--bad:#c92a2a}
@media screen{:root[data-theme=dark]{color-scheme:dark;--text:#cbd5e1;--muted:#94a3b8;--bg:#161618;--panel:#20232a;--line:#33373f;--accent:oklch(.78 .16 200);--ok:#69db7c;--warn:#ffc078;--bad:#ff8787}}
*{box-sizing:border-box}
body{margin:0 auto;padding:28px 32px 48px;max-width:860px;background:var(--bg);color:var(--text);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-wrap:break-word}
h1{font-size:26px;line-height:1.25;margin:0 0 12px}h2{font-size:19px;line-height:1.3;margin:32px 0 10px}h3{font-size:16px;margin:22px 0 6px}h4,h5,h6{font-size:16px;margin:18px 0 6px;color:var(--muted)}
p,ul,ol,dl,table,pre,blockquote,details,figure{margin:0 0 14px}ul,ol{padding-left:24px}li{margin:5px 0}li>ul,li>ol{margin-bottom:0}dt{font-weight:600}dd{margin:0 0 8px 16px}
a{color:var(--accent)}small,caption,figcaption{color:var(--muted);font-size:14px}mark{background:var(--accent);color:var(--bg);border-radius:3px;padding:0 3px}
code,pre,kbd{font-family:"SF Mono",Monaco,Consolas,"Courier New",monospace;font-size:14px}code,kbd{background:var(--panel);border-radius:4px;padding:2px 5px}pre{background:var(--panel);border-radius:8px;padding:14px;overflow:auto}pre code{padding:0;background:none}
table{width:100%;border-collapse:collapse}th{text-align:left;color:var(--muted);font-weight:600;font-size:14px}th,td{padding:8px 12px 8px 0;border-bottom:1px solid var(--line);vertical-align:top}
blockquote{padding:12px 16px;background:var(--panel);border-radius:8px}blockquote>:last-child{margin-bottom:0}hr{border:0;border-top:1px solid var(--line);margin:28px 0}summary{cursor:pointer;font-weight:600}
input[type=checkbox],input[type=radio]{accent-color:var(--accent);width:16px;height:16px;margin:0 8px 0 0;vertical-align:-2px}
li:has(>input[type=checkbox]),li:has(>label>input[type=checkbox]),li:has(>p>input[type=checkbox]){list-style:none;margin-left:-24px}
input[type=checkbox]:disabled{appearance:none;border:1.5px solid var(--muted);border-radius:4px;background:center/12px no-repeat;opacity:1}
input[type=checkbox]:disabled:checked{border-color:var(--accent);background-color:var(--accent);background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.3 5 8.7l4.5-5.2' fill='none' stroke='%23fff' stroke-width='2'/%3E%3C/svg%3E");print-color-adjust:exact}
[data-theme=dark] input[type=checkbox]:disabled:checked{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.3 5 8.7l4.5-5.2' fill='none' stroke='%23161618' stroke-width='2'/%3E%3C/svg%3E")}
button,select,textarea,input:not([type=checkbox],[type=radio],[type=range],[type=color]){font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:6px 12px}button{cursor:pointer}
progress,input[type=range]{accent-color:var(--accent);width:100%}img,svg,video,canvas{max-width:100%}
${PRINT}`;

// Runs before the content. WebRTC is the one way out a CSP does not close (the
// `webrtc` directive is not implemented by Chromium); a frame made by a script
// gets it back, so this is a precaution and not a wall. In the app, links are
// handed over instead of followed (the frame may go nowhere), the app asks for
// printing, and it keeps the scroll position across a reload: the page has no
// storage and Chromium clears its `name`.
const SCRIPT = `for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport'])delete window[k];
if(parent!==window){
addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a[href]');if(!a||e.defaultPrevented)return;const h=a.getAttribute('href');if(h.startsWith('#'))return;e.preventDefault();parent.postMessage({caretaker:1,type:'link',href:a.href},'*')});
addEventListener('message',e=>{const m=e.data;if(e.source!==parent||!m||m.caretaker!==1)return;if(m.type==='print')print();if(m.type==='scroll')scrollTo(0,m.y)});
addEventListener('scroll',()=>{if(innerHeight)parent.postMessage({caretaker:1,type:'scroll',y:scrollY},'*')});
}`;

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** A whole HTML document. Exported, it is a file of its own: light, and with
 *  the same policy, so that it stays offline there too. */
export function canvasDocument(
  canvas: Pick<Canvas, 'name' | 'format' | 'content' | 'kind' | 'steps'>,
  mode: 'app' | 'file',
  theme: 'light' | 'dark' = 'dark',
): string {
  const body =
    canvas.format === 'markdown'
      ? marked.parse(canvasSource(canvas), { async: false, gfm: true })
      : canvas.content;
  const policy =
    mode === 'file' ? `<meta http-equiv="Content-Security-Policy" content="${CSP}">\n` : '';
  return `<!DOCTYPE html>
<html${mode === 'app' && theme === 'dark' ? ' data-theme="dark"' : ''}>
<head>
<meta charset="utf-8">
${policy}<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(canvas.name)}</title>
<style>${STYLE}</style>
<script>${SCRIPT}</script>
</head>
<body>
${body}
</body>
</html>`;
}

/** `Content-Disposition` for a name in any script: an ASCII one for old
 *  clients, and the real one encoded. */
export function attachmentHeader(name: string, extension: string): string {
  const base =
    name
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'canvas';
  const ascii =
    base
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]+/g, '')
      .trim() || 'canvas';
  const encoded = encodeURIComponent(`${base}.${extension}`).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}.${extension}"; filename*=UTF-8''${encoded}`;
}

export function registerCanvases(app: Hono): void {
  const notFound = { error: 'Canvas not found.' };
  const ofTheChat = { error: 'A checklist stays with its conversation.' };

  app.get(`${CANVAS_BASE}/:id`, async (c) => {
    const canvas = await readCanvas(c.req.param('id'));
    if (!canvas) return c.text('Not found', 404);
    // Printing counts as a dialog, which only the frame made for it may open.
    const sandbox =
      c.req.query('print') === undefined ? 'allow-scripts' : 'allow-scripts allow-modals';
    c.header('Content-Security-Policy', `sandbox ${sandbox}; ${CSP}`);
    c.header('Cache-Control', 'no-store');
    c.header('X-DNS-Prefetch-Control', 'off');
    return c.html(canvasDocument(canvas, 'app', c.req.query('theme') === 'light' ? 'light' : 'dark'));
  });

  app.get(`${CANVAS_BASE}/:id/export`, async (c) => {
    const canvas = await readCanvas(c.req.param('id'));
    if (!canvas) return c.text('Not found', 404);
    const source = c.req.query('as') === 'source' && canvas.format === 'markdown';
    c.header('Content-Type', `${source ? 'text/markdown' : 'text/html'}; charset=utf-8`);
    c.header('Content-Disposition', attachmentHeader(canvas.name, source ? 'md' : 'html'));
    c.header('Content-Security-Policy', 'sandbox');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(source ? canvasSource(canvas) : canvasDocument(canvas, 'file'));
  });

  // GUI internals, deliberately not in the OpenAPI document. The canvases of a
  // conversation travel on the WebSocket, which knows which one is open.
  app.get('/api/canvases', async (c) => c.json(await savedCanvases()));

  app.patch('/api/canvases/:id', async (c) => {
    const body = await c.req.json().catch(() => null);
    const { name, saved, open } = body ?? {};
    const bool = (v: unknown) => v === undefined || typeof v === 'boolean';
    if (
      (name !== undefined && (typeof name !== 'string' || !cleanName(name))) ||
      !bool(saved) ||
      !bool(open)
    ) {
      return c.json({ error: 'name must be a non-empty string, saved and open booleans.' }, 400);
    }
    const canvas = await readCanvas(c.req.param('id'));
    if (!canvas) return c.json(notFound, 404);
    if (saved && canvas.kind === 'checklist') return c.json(ofTheChat, 409);
    // Nothing would list it any more.
    if (saved === false && canvas.sessionId === null)
      return c.json({ error: 'Only deleting it is possible: it belongs to no conversation.' }, 409);
    const next = await changeCanvas(canvas.id, () => ({
      ...(name !== undefined ? { name: cleanName(name) } : {}),
      ...(saved !== undefined ? { saved } : {}),
      ...(open !== undefined ? { open } : {}),
    }));
    return next ? c.json(summaryOf(next)) : c.json(notFound, 404);
  });

  app.post('/api/canvases/:id/copy', async (c) => {
    const body = await c.req.json().catch(() => null);
    if ((await readCanvas(c.req.param('id')))?.kind === 'checklist') return c.json(ofTheChat, 409);
    const copy = await copyCanvas(
      c.req.param('id'),
      typeof body?.name === 'string' ? body.name : undefined,
    );
    return copy ? c.json(summaryOf(copy)) : c.json(notFound, 404);
  });

  // Only the mark: the view then sends the message that tells the agent.
  app.post('/api/canvases/:id/answer', async (c) => {
    const { revision, answer } = (await c.req.json().catch(() => null)) ?? {};
    if (answer !== 'given' && answer !== 'discarded')
      return c.json({ error: 'answer must be "given" or "discarded".' }, 400);
    const plan = await answerPlan(c.req.param('id'), revision, answer);
    return plan
      ? c.json(summaryOf(plan))
      : c.json({ error: 'The plan changed, or is not waiting for an answer.' }, 409);
  });

  app.delete('/api/canvases/:id', async (c) =>
    (await deleteCanvas(c.req.param('id'))) ? c.body(null, 204) : c.json(notFound, 404),
  );
}
