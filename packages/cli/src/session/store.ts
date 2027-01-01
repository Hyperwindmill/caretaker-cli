// Session store backed by JSONL files, one per session.
// Layout: <dataDir>/sessions/<agentId>/<sessionId>.jsonl
//
// Append-only writes for new messages. Meta updates the lists show (title,
// directory) rewrite the
// file atomically via temp+rename to keep "first line = current meta"
// invariant — this lets `listForAgent()` read a single line per session for
// the index view. Sort order in `listForAgent()` uses fs.stat.mtime, which
// is updated for free on every append, so we never have to rewrite the file
// just to bump a timestamp.

import { releaseSessionCanvases } from '../canvas/store.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  appendFile,
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
  open,
  utimes,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { WakeEvent } from '../types.js';
import type {
  ReportedContext,
  AssistantPart,
  AssistantUsage,
  MessageRecord,
  Session,
  SessionMetaRecord,
  SessionRequest,
  SessionWorktree,
  ToolAttachmentRecord,
} from './types.js';

export function dataDir(): string {
  return process.env.CARETAKER_HOME ?? join(homedir(), '.caretaker');
}

export function sessionsRoot(): string {
  return join(dataDir(), 'sessions');
}

function agentDir(agentId: string): string {
  return join(sessionsRoot(), agentId);
}

export function sessionFile(agentId: string, sessionId: string): string {
  return join(agentDir(agentId), `${sessionId}.jsonl`);
}

async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}

function nowIso(): string {
  return new Date().toISOString();
}

function serialize(record: unknown): string {
  return JSON.stringify(record) + '\n';
}

/** Concatenate text parts of an assistant turn into the canonical `content`
 *  string. Mirrors textConcat() in the server's chat_parts module. */
function textConcat(parts: AssistantPart[]): string {
  return parts
    .filter((p): p is Extract<AssistantPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('');
}

/** Parse a single line. Returns null for blank or malformed lines (caller logs). */
function parseLine(line: string): unknown | null {
  const trimmed = line.trimEnd();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function isMeta(rec: unknown): rec is SessionMetaRecord {
  return (
    !!rec &&
    typeof rec === 'object' &&
    (rec as { type?: unknown }).type === 'session_meta' &&
    (rec as { v?: unknown }).v === 1
  );
}

function isMessage(rec: unknown): rec is MessageRecord {
  if (!rec || typeof rec !== 'object') return false;
  const o = rec as { v?: unknown; type?: unknown; role?: unknown; compaction?: unknown };
  if (o.v !== 1) return false;
  if (o.type === 'compaction') return o.role === 'compaction' && !!o.compaction;
  if (o.type !== 'message') return false;
  return o.role === 'user' || o.role === 'assistant' || o.role === 'tool';
}

export interface CreateSessionInput {
  agentId: string;
  title: string;
  /** Optional explicit id. Defaults to a fresh uuid. */
  id?: string;
  /** Optional explicit createdAt (ISO). Defaults to now. Useful for tests. */
  createdAt?: string;
  /** Task cycle sessions only; written into the meta line when set. */
  taskId?: string;
  projectId?: string;
  /** The directory this session works in, '' for none. Every surface says it: a
   *  session without the key works where its agent's folder was (folders.ts). */
  workingDir?: string;
  worktree?: SessionMetaRecord['worktree'];
  taskRole?: SessionMetaRecord['taskRole'];
  pluginChoices?: Record<string, string>;
  reasoning?: string;
  coordinator?: true;
}

const writing = new Map<string, Promise<unknown>>();
/** One change of a file at a time: a message added while the file is being
 *  rewritten, or a meta line written from an older one, would lose something. */
function inTurn<T>(path: string, change: () => Promise<T>): Promise<T> {
  const done = (writing.get(path) ?? Promise.resolve()).then(change);
  const settled = done.then(() => {}, () => {}).then(() => {
    if (writing.get(path) === settled) writing.delete(path);
  });
  writing.set(path, settled);
  return done;
}

/** Create a new session: writes the initial meta line. Returns the meta. */
export async function createSession(input: CreateSessionInput): Promise<SessionMetaRecord> {
  const meta: SessionMetaRecord = {
    v: 1,
    type: 'session_meta',
    id: input.id ?? randomUUID(),
    agentId: input.agentId,
    title: input.title,
    createdAt: input.createdAt ?? nowIso(),
    ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    ...(input.workingDir !== undefined ? { workingDir: input.workingDir } : {}),
    ...(input.worktree ? { worktree: input.worktree } : {}),
    ...(input.taskRole !== undefined ? { taskRole: input.taskRole } : {}),
    ...(input.pluginChoices ? { pluginChoices: input.pluginChoices } : {}),
    ...(input.reasoning !== undefined ? { reasoning: input.reasoning } : {}),
    ...(input.coordinator ? { coordinator: true as const } : {}),
  };
  await ensureDir(agentDir(input.agentId));
  const path = sessionFile(input.agentId, meta.id);
  // `wx` flag: fail if file already exists. Prevents accidental id collision overwriting an existing session.
  await writeFile(path, serialize(meta), { mode: 0o600, flag: 'wx' });
  return meta;
}

/** Append a message record (user / assistant / tool) to an existing session. */
export async function appendMessage(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  record: MessageRecord,
): Promise<void> {
  const path = sessionFile(meta.agentId, meta.id);
  // `appendFile` with default flag `a` is the right primitive: writes are
  // atomic per-call on POSIX for payloads under PIPE_BUF (typically 4 KiB);
  // larger payloads can interleave between concurrent writers, but the store
  // is single-writer by design.
  await inTurn(path, () => appendFile(path, serialize(record), { mode: 0o600 }));
}

/**
 * Read a session in full. The latest `session_meta` record wins (so retitles
 * appended without a rewrite are honored too — the rewrite path is the
 * preferred one, but this keeps the reader robust).
 *
 * Lines that fail to parse or have an unknown `type`/`v` are skipped with
 * a console warning; the rest of the file is still returned.
 */
export async function readSession(agentId: string, sessionId: string): Promise<Session> {
  const path = sessionFile(agentId, sessionId);
  const raw = await readFile(path, 'utf8');
  const lines = raw.split('\n');

  let meta: SessionMetaRecord | null = null;
  const messages: MessageRecord[] = [];

  for (let i = 0; i < lines.length; i++) {
    const parsed = parseLine(lines[i]!);
    if (parsed === null) continue;
    if (isMeta(parsed)) {
      meta = parsed;
      continue;
    }
    if (isMessage(parsed)) {
      messages.push(parsed);
      continue;
    }
    console.warn(`[session/store] skipping unknown record at ${path}:${i + 1}`);
  }

  if (!meta) throw new Error(`session ${sessionId} for agent ${agentId} has no meta record`);
  return { meta, messages };
}

/** Index-style listing for an agent: latest meta only, sorted by mtime desc. */
export interface SessionListEntry {
  meta: SessionMetaRecord;
  updatedAt: Date;
  /** Nothing was written in it since it was archived. */
  archived?: true;
}

/** Without those in the archive, unless asked `withArchived`. */
export async function listForAgent(agentId: string, { withArchived = false } = {}): Promise<SessionListEntry[]> {
  const dir = agentDir(agentId);
  if (!existsSync(dir)) return [];

  const files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl'));
  const entries: SessionListEntry[] = [];

  for (const f of files) {
    const path = join(dir, f);
    try {
      const meta = await readFirstMeta(path);
      if (!meta) continue;
      // Task cycle sessions are reached through their task, never the chat list.
      if (meta.taskId) continue;
      const st = await stat(path);
      const archived = !!meta.archivedAt && st.mtime.getTime() <= Date.parse(meta.archivedAt);
      if (archived && !withArchived) continue;
      entries.push({ meta, updatedAt: st.mtime, ...(archived ? { archived } : {}) });
    } catch (err) {
      console.warn(`[session/store] failed to read ${path}:`, err);
    }
  }

  entries.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return entries;
}

/** Read just enough of a file to extract the first meta line. */
async function readFirstMeta(path: string): Promise<SessionMetaRecord | null> {
  const fh = await open(path, 'r');
  try {
    // Read a single chunk; first line is typically <300 bytes for meta.
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    if (bytesRead === 0) return null;
    const text = buf.subarray(0, bytesRead).toString('utf8');
    const newline = text.indexOf('\n');
    const firstLine = newline >= 0 ? text.slice(0, newline) : text;
    const parsed = parseLine(firstLine);
    return isMeta(parsed) ? parsed : null;
  } finally {
    await fh.close();
  }
}

/**
 * Atomic title rewrite: read the whole file, replace the meta lines,
 * write to a temp file and rename. The rename is atomic on POSIX; on Windows
 * it's atomic when the target is on the same volume (which it always is here).
 * Returns the new meta.
 */
export async function updateTitle(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  title: string,
): Promise<SessionMetaRecord> {
  return patchMeta(meta, (m) => ({ ...m, title }));
}

/** Change every meta line of a file: the first is what the lists read, the last
 *  what readSession() returns. Atomic, see updateTitle. With `keepDate` the file
 *  keeps its own, which is the conversation's in the lists. */
function patchMeta(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  change: (m: SessionMetaRecord) => SessionMetaRecord,
  keepDate = false,
): Promise<SessionMetaRecord> {
  const path = sessionFile(meta.agentId, meta.id);
  return inTurn(path, () => rewriteMeta(path, change, keepDate));
}

async function rewriteMeta(
  path: string,
  change: (m: SessionMetaRecord) => SessionMetaRecord,
  keepDate: boolean,
): Promise<SessionMetaRecord> {
  const { atime, mtime } = await stat(path);
  const lines = (await readFile(path, 'utf8')).split('\n');
  let last: SessionMetaRecord | null = null;
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseLine(lines[i]!);
    if (!isMeta(parsed)) continue;
    last = change(parsed);
    lines[i] = JSON.stringify(last);
  }
  if (!last) throw new Error(`${path} has no meta to update`);

  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmp, lines.join('\n'), { mode: 0o600 });
  if (keepDate) await utimes(tmp, atime, mtime);
  await rename(tmp, path);
  return last;
}

/** Add a meta line, which readSession() prefers to those before it. */
function appendMeta(
  { agentId, id }: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  change: (m: SessionMetaRecord) => SessionMetaRecord | null,
): Promise<void> {
  const path = sessionFile(agentId, id);
  return inTurn(path, async () => {
    const record = change((await readSession(agentId, id)).meta);
    if (record) await appendFile(path, serialize(record), { mode: 0o600 });
  });
}

/** Persist the Claude Code session id by appending a fresh meta line
 *  (readSession picks the latest meta; listForAgent keeps using the first). */
export async function updateClaudeSessionId(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  claudeSessionId: string,
): Promise<void> {
  await appendMeta(meta, (m) => ({ ...m, claudeSessionId }));
}

/** Move a session to another directory (`set_workspace`). Rewrites the first line
 *  too, so that the lists show it where it now is. */
export async function updateSessionWorkspace(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  ws: { workingDir: string; projectId?: string },
): Promise<void> {
  await patchMeta(meta, ({ projectId: _p, ...rest }) => ({ ...rest, ...ws }));
}

/** An external agent's own session belongs to the directory it was opened in, so
 *  the next turn elsewhere opens another. */
const elsewhere = ({ claudeSessionId: _c, acpSessionId: _a, ...meta }: SessionMetaRecord): SessionMetaRecord => meta;

/** Into a worktree: a new one, or the one it had left. */
export async function enterSessionWorktree(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  to: { workingDir: string; worktree: SessionWorktree; projectId?: string },
): Promise<void> {
  await patchMeta(meta, ({ leftWorktree: _l, ...m }) => ({ ...elsewhere(m), ...to }), true);
}

/** The pull request opened for its branch. */
export async function setSessionRequest(meta: Pick<SessionMetaRecord, 'agentId' | 'id'>, request: SessionRequest): Promise<void> {
  await patchMeta(meta, (m) => ({ ...m, request }), true);
}

/** Back to the folder its worktree was made from. The worktree stays where it is,
 *  or is gone when its work is on `closedBranch`. */
export async function leaveSessionWorktree(meta: Pick<SessionMetaRecord, 'agentId' | 'id'>, closedBranch?: string): Promise<void> {
  await patchMeta(
    meta,
    ({ worktree, leftWorktree, ...rest }) => {
      const left = leftWorktree ?? (worktree && { ...worktree, workingDir: rest.workingDir ?? worktree.path });
      return {
        ...(worktree ? { ...elsewhere(rest), workingDir: worktree.from } : rest),
        ...(closedBranch ? { closedBranch } : left ? { leftWorktree: left } : {}),
      };
    },
    true,
  );
}

/** Copy the directory of a session's last meta line to its first, for the files
 *  written when `set_workspace` only appended. Keeps the file's date, which is
 *  the conversation's in the lists. */
export async function settleFirstMeta(agentId: string, sessionId: string): Promise<void> {
  const path = sessionFile(agentId, sessionId);
  const first = await readFirstMeta(path);
  if (!first || first.taskId) return;
  const { workingDir, projectId } = (await readSession(agentId, sessionId)).meta;
  if (first.workingDir === workingDir && first.projectId === projectId) return;
  // Undefined keys are left out of the JSON.
  await patchMeta({ agentId, id: sessionId }, (m) => ({ ...m, workingDir, projectId }), true);
}

/** Have a session coordinate the tasks of `projectId`, or no longer (null). */
export async function updateSessionCoordinator(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  projectId: string | null,
): Promise<void> {
  await patchMeta(meta, (m) => ({ ...m, coordinator: projectId !== null, ...(projectId !== null ? { projectId } : {}) }), true);
}

/** Put a session in the archive, or take it out. It keeps its date. */
export async function setSessionArchived(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  archived: boolean,
): Promise<void> {
  const now = nowIso();
  await patchMeta(meta, ({ archivedAt: _a, ...m }) => (archived ? { ...m, archivedAt: now } : { ...m, restoredAt: now }), true);
}

/** Persist the choices made in the plugins' menus, same pattern. */
export async function updateSessionPluginChoices(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  pluginChoices: Record<string, string>,
): Promise<void> {
  await appendMeta(meta, (m) => ({ ...m, pluginChoices }));
}

/** Persist the reasoning level, same pattern. With `from`, not over
 *  another one chosen meanwhile. */
export async function updateSessionReasoning(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  reasoning: string,
  from?: string,
): Promise<void> {
  await appendMeta(meta, (m) => (from !== undefined && (m.reasoning ?? from) !== from ? null : { ...m, reasoning }));
}

export async function updateAcpSessionId(
  meta: Pick<SessionMetaRecord, 'agentId' | 'id'>,
  acpSessionId: string,
): Promise<void> {
  await appendMeta(meta, (m) => ({ ...m, acpSessionId }));
}

export async function deleteSession(agentId: string, sessionId: string): Promise<void> {
  const path = sessionFile(agentId, sessionId);
  await rm(path, { force: true });
  const attDir = attachmentsDir(sessionId);
  await rm(attDir, { recursive: true, force: true });
  await releaseSessionCanvases(sessionId);
}

// ─── Message builders ───────────────────────────────────────────────────────

export function userMessage(
  content: string,
  opts?: { id?: string; createdAt?: string; attachments?: ToolAttachmentRecord[]; expanded?: string; ownText?: string; wake?: WakeEvent[] },
): MessageRecord {
  return {
    v: 1,
    type: 'message',
    id: opts?.id ?? randomUUID(),
    role: 'user',
    content,
    ...(opts?.expanded != null ? { expanded: opts.expanded } : {}),
    ...(opts?.ownText != null ? { ownText: opts.ownText } : {}),
    ...(opts?.wake ? { wake: opts.wake } : {}),
    ...(opts?.attachments ? { attachments: opts.attachments } : {}),
    createdAt: opts?.createdAt ?? nowIso(),
  };
}

export function assistantMessage(
  parts: AssistantPart[],
  usage?: AssistantUsage,
  opts?: { id?: string; createdAt?: string; model?: string; context?: ReportedContext },
): MessageRecord {
  const content = textConcat(parts);
  return {
    v: 1,
    type: 'message',
    id: opts?.id ?? randomUUID(),
    role: 'assistant',
    content,
    parts,
    ...(opts?.model ? { model: opts.model } : {}),
    ...(usage ? { usage } : {}),
    ...(opts?.context ? { context: opts.context } : {}),
    createdAt: opts?.createdAt ?? nowIso(),
  };
}

export function attachmentsDir(sessionId: string): string {
  return join(dataDir(), 'attachments', sessionId);
}

export async function saveAttachment(
  sessionId: string,
  data: Buffer,
  extension: string,
): Promise<string> {
  const uuid = randomUUID();
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  const id = `${uuid}${ext}`;
  const dir = attachmentsDir(sessionId);
  await ensureDir(dir);
  await writeFile(join(dir, id), data);
  return id;
}

export async function readAttachment(sessionId: string, id: string): Promise<Buffer> {
  const path = join(attachmentsDir(sessionId), id);
  return await readFile(path);
}

export function toolMessage(
  toolCallId: string,
  content: string,
  attachments?: ToolAttachmentRecord[],
  opts?: { id?: string; createdAt?: string },
): MessageRecord {
  return {
    v: 1,
    type: 'message',
    id: opts?.id ?? randomUUID(),
    role: 'tool',
    toolCallId,
    content,
    ...(attachments ? { attachments } : {}),
    createdAt: opts?.createdAt ?? nowIso(),
  };
}

// ─── For tests / introspection ──────────────────────────────────────────────

export const __forTesting = { sessionPath: sessionFile, agentDir, readFirstMeta };
