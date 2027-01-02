/** Formatting helpers for the collapsed tool block in MessageList. Pure, no React. */
import i18n from './i18n/index.js';

export type ToolKind =
  | 'read' | 'write' | 'edit' | 'delete' | 'move' | 'list' | 'search' | 'find'
  | 'shell' | 'fetch' | 'webSearch' | 'memory' | 'conversation' | 'skill' | 'command'
  | 'agent' | 'email' | 'wake' | 'terminal' | 'worktree' | 'workspace' | 'context' | 'task' | 'plan' | 'todo';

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
  readskill: 'skill', skill: 'skill',
  invokecommand: 'command', slashcommand: 'command',
  invokeagent: 'agent', task: 'agent', agent: 'agent',
  setworkspace: 'workspace', getagentcontext: 'context', todowrite: 'todo', updateplan: 'todo',
};
// Tools of one family: the icon says which, the label what this one does
// (`toolPreview.action.*`, same keys), or deleting a task would look like reading it.
const ACTIONS = {
  taskgetstate: 'task', taskcreate: 'task', taskupdatechecklist: 'task', taskupdatechecklistitem: 'task',
  taskupdatedetails: 'task', taskaddmessage: 'task', taskcomplete: 'task', taskblock: 'task', taskunblock: 'task',
  taskyield: 'task', taskactivate: 'task', taskunpause: 'task', tasksearch: 'task', taskdiscardworktree: 'task',
  taskarchive: 'task', taskunarchive: 'task', taskdelete: 'task', tasksetagent: 'task', tasksubmitplan: 'plan',
  projectlist: 'task',
  taskstart: 'task', taskmessage: 'task', taskread: 'task', tasklist: 'task', taskstop: 'task',
  tasksendfeedback: 'task', taskproposemerge: 'task',
  emaillistaccounts: 'email', emailsend: 'email', emailfetch: 'email', emailread: 'email',
  wakeschedule: 'wake', wakecancel: 'wake',
  terminallist: 'terminal', terminalread: 'terminal',
  worktreeenter: 'worktree', worktreeleave: 'worktree',
  listskills: 'skill', listcommands: 'command', listagents: 'agent',
} satisfies Record<string, ToolKind>;
type Action = keyof typeof ACTIONS;
const isAction = (name: string): name is Action => Object.hasOwn(ACTIONS, name);

/** Caretaker's own MCP servers, as `mcp__<name>__` or `mcp__caretaker-<name>__`. */
const OWN_SERVERS = new Set(['task', 'email', 'memory', 'wake', 'terminal', 'worktree', 'coordinator', 'caretaker']);

/** What a call is, whatever the casing or `_`/`-` of its name. The tables apply to bare names
 *  and to caretaker's own MCP servers only: a third party's `delete` is not a file deletion. */
function identify(name: string): { kind: ToolKind; action?: Action } | null {
  const m = /^mcp__(.+?)__(.*)$/.exec(name);
  if (m && !OWN_SERVERS.has(m[1].replace(/^caretaker-/, ''))) return null;
  const bare = (m ? m[2] : name).toLowerCase().replace(/[_-]/g, '');
  if (isAction(bare)) return { kind: ACTIONS[bare], action: bare };
  return Object.hasOwn(KINDS, bare) ? { kind: KINDS[bare] } : null;
}

const PATH_KEYS = ['path', 'file_path', 'filePath', 'Path', 'AbsolutePath', 'TargetFile', 'notebook_path', 'DirectoryPath'];

const first = (o: Record<string, unknown>, keys: string[]): unknown =>
  keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== '');
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

function summarize(obj: Record<string, unknown>, kind: ToolKind | null, max: number): string | null {
  if (kind === 'move') {
    const from = str(first(obj, ['from', 'source', 'old_path']));
    const to = str(first(obj, ['to', 'destination', 'new_path']));
    if (from && to) return truncate(moved(from, to), max);
  }

  if (kind === 'terminal') {
    const line = [num(obj.terminal) !== undefined ? `#${obj.terminal}` : '', str(obj.search) ? `"${obj.search}"` : ''].filter(Boolean).join(' · ');
    return truncate(line, max);
  }

  const path = str(first(obj, PATH_KEYS));
  const pattern = str(first(obj, ['pattern', 'Pattern', 'query', 'Query', 'regex']));
  if (kind === 'conversation') {
    const at = num(obj.from);
    const search = str(obj.search);
    if (search) return truncate(`"${search}"`, max);
    if (at !== undefined) return `#${at}`;
  }
  if (kind && pattern) {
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

  // The rest of an unknown tool's arguments is not ours to choose from: its JSON says more.
  if (!kind) return str(obj.toolSummary) ? truncate(obj.toolSummary as string, max) : Object.keys(obj).length ? null : '';

  const url = str(first(obj, ['url', 'Url', 'URL']));
  if (url) return truncate(url.replace(/^[a-z]+:\/\//i, '').replace(/\/$/, ''), max);

  if (kind === 'email') {
    const recipients = Array.isArray(obj.to) ? obj.to.map(String).join(', ') : str(obj.to);
    const account = num(obj.uid) !== undefined ? [obj.account, `#${obj.uid}`] : [];
    const line = (recipients ? [recipients, obj.subject] : account).filter(Boolean).join(' · ');
    if (line) return truncate(line, max);
  }
  if (kind === 'agent') {
    const line = [first(obj, ['name', 'agent', 'subagent_type']), first(obj, ['description', 'task'])].filter(str).join(' · ');
    if (line) return truncate(line, max);
  }
  const id = ['name', 'skill', 'bash_id', 'title', 'task_id', 'project_id', 'description', 'note', 'id', 'account']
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
 *  An unknown tool keeps its raw name and, unless it has a path or a command, its JSON. */
export function toolView(name: string, args: unknown, max = 80): ToolView {
  const known = identify(name);
  const kind = known?.kind ?? null;
  const obj = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : null;
  const summary = (obj && summarize(obj, kind, max)) ?? previewJson(args, max);
  const label = !known ? name : known.action ? i18n.t(`toolPreview.action.${known.action}`) : i18n.t(`toolPreview.kind.${known.kind}`);
  return { kind, label, summary };
}

/** The one file a call reads or changes, and where in it, to open it beside the chat. */
export function toolFile(name: string, args: unknown): { path: string; line?: number; text?: string } | null {
  const kind = identify(name)?.kind;
  if ((kind !== 'read' && kind !== 'write' && kind !== 'edit') || !args || typeof args !== 'object') return null;
  const obj = args as Record<string, unknown>;
  const path = str(first(obj, PATH_KEYS));
  if (!path) return null;
  const edit = Array.isArray(obj.edits) ? ((obj.edits[0] ?? {}) as Record<string, unknown>) : obj;
  return {
    path,
    line: num(first(obj, ['StartLine', 'start_line', 'offset'])),
    text: kind === 'edit' ? str(first(edit, ['newString', 'new_string', 'ReplacementContent'])) : undefined,
  };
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

/** `from → to` without the folders they share: a move to another folder says which. */
function moved(from: string, to: string): string {
  const [a, b] = [from, to].map((p) => p.split(/[/\\]/).filter((part) => part && part !== '.'));
  let shared = 0;
  while (shared < Math.min(a.length, b.length) - 1 && a[shared] === b[shared]) shared++;
  return `${a.slice(shared).join('/') || from} → ${b.slice(shared).join('/') || to}`;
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
