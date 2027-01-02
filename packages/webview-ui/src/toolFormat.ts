/** Formatting helpers for the collapsed tool block in MessageList. Pure, no React. */
import i18n from './i18n/index.js';

export type ToolKind =
  | 'read' | 'write' | 'edit' | 'delete' | 'move' | 'list' | 'search' | 'find'
  | 'shell' | 'fetch' | 'webSearch' | 'memory' | 'conversation' | 'skill' | 'command'
  | 'agent' | 'email' | 'wake' | 'worktree' | 'workspace' | 'context' | 'task' | 'plan' | 'todo';

export interface ToolView {
  kind: ToolKind | null;
  label: string;
  summary: string;
}

// Keys are lowercased names without `_`/`-`: one entry per tool, whichever runner calls it.
const KINDS: Record<string, ToolKind> = {
  readfile: 'read', readdocument: 'read', readimage: 'read', readattachment: 'read', read: 'read',
  notebookread: 'read', viewfile: 'read',
  write: 'write', writetofile: 'write',
  edit: 'edit', multiedit: 'edit', notebookedit: 'edit', editfile: 'edit',
  replacefilecontent: 'edit', multireplacefilecontent: 'edit', applypatch: 'edit',
  delete: 'delete', move: 'move',
  ls: 'list', listdir: 'list',
  grep: 'search', grepsearch: 'search', codebasesearch: 'search',
  glob: 'find', findbyname: 'find',
  bash: 'shell', bashoutput: 'shell', runcommand: 'shell', shell: 'shell', execcommand: 'shell',
  fetch: 'fetch', webfetch: 'fetch', readurlcontent: 'fetch',
  websearch: 'webSearch', searchweb: 'webSearch',
  memoryread: 'memory', readconversation: 'conversation',
  listskills: 'skill', readskill: 'skill', skill: 'skill',
  listcommands: 'command', invokecommand: 'command', slashcommand: 'command',
  listagents: 'agent', invokeagent: 'agent', task: 'agent', agent: 'agent',
  setworkspace: 'workspace', getagentcontext: 'context', todowrite: 'todo', updateplan: 'todo',
  tasksubmitplan: 'plan',
};
const NAMESPACES: Record<string, ToolKind> = {
  email: 'email', task: 'task', wake: 'wake', worktree: 'worktree', memory: 'memory',
  coordinator: 'task', caretaker: 'task',
};

/** Caretaker's kind of tool, whatever the casing or `_`/`-`. The table applies to bare names
 *  and to caretaker's own MCP servers only: a third party's `delete` is not a file deletion. */
function kindOf(name: string): ToolKind | null {
  const m = /^mcp__(.+?)__(.*)$/.exec(name);
  const bare = (m ? m[2] : name).toLowerCase().replace(/[_-]/g, '');
  if (!m) return KINDS[bare] ?? null;
  const ns = NAMESPACES[m[1].replace(/^caretaker-/, '')];
  if (!ns) return null;
  // Claude Code sees email and memory through the bridge, as `mcp__task__*`.
  return KINDS[bare] ?? (bare.startsWith('email') ? 'email' : ns);
}

const first = (o: Record<string, unknown>, keys: string[]): unknown =>
  keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== '');
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

function summarize(obj: Record<string, unknown>, kind: ToolKind | null, max: number): string | null {
  const from = str(first(obj, ['from', 'source', 'old_path']));
  const to = str(first(obj, ['to', 'destination', 'new_path']));
  if (from && to && kind !== 'email') return `${basename(from)} → ${basename(to)}`;

  const path = str(first(obj, ['path', 'file_path', 'filePath', 'Path', 'AbsolutePath', 'TargetFile', 'notebook_path', 'DirectoryPath']));
  const pattern = str(first(obj, ['pattern', 'Pattern', 'query', 'Query', 'regex']));
  if (kind === 'conversation') {
    const at = num(obj.from);
    const search = str(obj.search);
    if (search) return truncate(`"${search}"`, max);
    if (at !== undefined) return `#${at}`;
  }
  if (pattern) {
    const where = str(first(obj, ['SearchPath', 'SearchDirectory'])) ?? path ?? str(first(obj, ['include', 'glob']));
    return truncate(`"${pattern}"${where ? ` · ${basename(where)}` : ''}`, max);
  }
  if (path) {
    let start = num(first(obj, ['StartLine', 'start_line']));
    let end = num(first(obj, ['EndLine', 'end_line']));
    const offset = num(obj.offset);
    const limit = num(obj.limit);
    if (start === undefined && offset !== undefined) {
      start = offset;
      if (limit !== undefined) end = offset + limit - 1;
    }
    const range = end !== undefined ? `:${start ?? 1}–${end}` : start !== undefined ? `:${start}` : '';
    return `${basename(path)}${range}`;
  }

  let cmd = first(obj, ['command', 'cmd', 'CommandLine']);
  if (Array.isArray(cmd)) {
    const parts = cmd.map(String);
    cmd = (/^(ba|z)?sh$/.test(parts[0] ?? '') && /^-\w*c$/.test(parts[1] ?? '') ? parts.slice(2) : parts).join(' ');
  }
  if (typeof cmd === 'string' && cmd) return truncate(cmd, max);

  const url = str(first(obj, ['url', 'Url', 'URL']));
  if (url) return truncate(url.replace(/^[a-z]+:\/\//i, '').replace(/\/$/, ''), max);

  const subject = str(obj.subject);
  const recipients = Array.isArray(obj.to) ? obj.to.map(String).join(', ') : to;
  if (recipients && subject) return truncate(`${recipients} · ${subject}`, max);
  const id = ['name', 'skill', 'agent', 'subagent_type', 'bash_id', 'title', 'task_id', 'project_id', 'description', 'task', 'note', 'id', 'account']
    .map((k) => obj[k])
    .find((v) => (typeof v === 'string' && v) || typeof v === 'number');
  if (id !== undefined) return truncate(String(id), max);
  const ids = obj.ids;
  if (Array.isArray(ids) && ids.length) return truncate(ids.join(', '), max);
  if (str(obj.toolSummary)) return truncate(obj.toolSummary as string, max);
  // Arguments that say nothing worth a line: no JSON in its place.
  if (kind === 'todo' || (kind === 'workspace' && obj.agent_default) || !Object.keys(obj).length) return '';
  const patched = kind === 'edit' ? str(obj.input)?.matchAll(/^\*\*\* \w+ File: (.+)$/gm) : undefined;
  return patched ? truncate([...patched].map((m) => basename(m[1].trim())).join(', '), max) : null;
}

/** Friendly label, kind and one-line summary of a tool call for the collapsed header.
 *  Unknown tools keep their raw name; summaries are key-based so they improve too. */
export function toolView(name: string, args: unknown, max = 80): ToolView {
  const kind = kindOf(name);
  const obj = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : null;
  const summary = (obj && summarize(obj, kind, max)) ?? previewJson(args, max);
  return { kind, label: kind ? i18n.t(`toolPreview.kind.${kind}`) : name, summary };
}

/** Arguments cut anywhere while they are being written, as text to read: the
 *  escapes that make them JSON are undone, one cut in two is left out. */
export function draftText(json: string): string {
  return json
    .replace(/^\s*\{\s*"[^"]*"\s*:\s*"?/, '')
    .replace(/\\(u[0-9a-fA-F]{0,4}|.|$)/gs, (_, c: string) => {
      if (c === 'n') return '\n';
      if (c === 't') return '\t';
      if (c.startsWith('u')) return c.length === 5 ? String.fromCharCode(parseInt(c.slice(1), 16)) : '';
      return c === 'r' ? '' : c;
    });
}

/** Neutral outcome hint for the collapsed header: line count if multiline, else size. */
export function resultMetric(result: string): string {
  const trimmed = result.replace(/\n+$/, '');
  if (trimmed.includes('\n')) return i18n.t('toolPreview.metric.lines', { count: trimmed.split('\n').length });
  const bytes = result.length;
  return bytes >= 1024
    ? i18n.t('toolPreview.metric.kb', { n: (bytes / 1024).toFixed(1) })
    : i18n.t('toolPreview.metric.bytes', { n: bytes });
}

/** Pretty-printed args for the expanded body; empty for null / {} so the block is skipped. */
export function prettyArgs(value: unknown, max = 2000): string {
  try {
    const s = JSON.stringify(value, null, 2);
    if (s === undefined || s === '{}' || s === 'null') return '';
    return truncate(s, max);
  } catch {
    return '';
  }
}

function basename(p: string): string {
  const parts = p.split(/[/\\]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : p;
}

function previewJson(value: unknown, max = 80): string {
  try {
    const s = JSON.stringify(value);
    if (s === undefined) return '';
    return truncate(s, max);
  } catch {
    return '';
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Placement of the compact tool-bubble popover. `.messages` clips both axes
 *  (overflow-y:auto forces overflow-x to auto), so the popover is position:fixed
 *  and this computes its viewport coordinates: clamp horizontally, and flip above
 *  the chip when it sits low enough that opening below would run off-screen. */
export interface PopoverPos {
  left: number;
  top?: number;
  bottom?: number;
  maxWidth: number;
}

export function popoverPosition(
  rect: { top: number; left: number; bottom: number },
  vw: number,
  vh: number,
  gap = 6,
  width = 480,
): PopoverPos {
  const maxWidth = Math.min(width, vw - 16);
  const left = Math.max(8, Math.min(rect.left, vw - 8 - maxWidth));
  const placeAbove = rect.top > vh * 0.6;
  return placeAbove
    ? { left, bottom: vh - rect.top + gap, maxWidth }
    : { left, top: rect.bottom + gap, maxWidth };
}
