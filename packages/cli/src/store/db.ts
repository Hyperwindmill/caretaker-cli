import { codedNote } from '../lib/coded.js';
import type { ForgeKind, RequestNow } from '../types.js';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { existsSync, mkdirSync } from 'node:fs';
import { Store } from '@morphql/store';
import { FolderAdapter } from '@morphql/store/node';
import { loadConfig, saveConfig } from './json.js';
import { deleteSession } from '../session/store.js';

export interface ChecklistItem {
  id: string;
  text: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped';
  order: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  workingDir: string;
  agentId: string;
  active: boolean;
  plannerAgentId?: string | null;
  reviewerAgentId?: string | null;
  planningEnabled?: boolean | null;
  reviewEnabled?: boolean | null;
  sddEnabled?: boolean | null;
}

export interface Task {
  /** `<projectId>-<seq>`. OPAQUE — never parse it; projectId and seq below
   *  are the source of truth. Embedded verbatim in the worktree dir name
   *  (~/.caretaker/worktrees/<id>) and container name (caretaker-task-<id>). */
  id: string;
  projectId: string;
  /** Per-project sequence number; stored, never derived from id. */
  seq: number;
  title: string;
  objective: string;
  checklist: ChecklistItem[];
  status: 'draft' | 'planning' | 'active' | 'reviewing' | 'paused' | 'blocked' | 'done';
  blockedReason: string | null;
  noProgressCount: number;
  maxNoProgress: number;
  lockedAt: string | null;
  branch?: string | null;
  worktreePath?: string | null;
  archived?: boolean;
  agentId?: string | null;
  plannerAgentId?: string | null;
  reviewerAgentId?: string | null;
  planningEnabled?: boolean | null;
  reviewEnabled?: boolean | null;
  sddEnabled?: boolean | null;
  /** Per-invocation wall-clock budget (seconds). Inherits from the project; unset = default. */
  maxRunSeconds?: number | null;
  /** Name of the docker container isolating this task's runs (set when the
   *  project has a dockerImage). Parallel to branch/worktreePath. */
  dockerContainer?: string | null;
  /** The chat that started it: its title and objective are that agent's words,
   *  the user's are in the thread (`TaskMessage.ownText`). */
  origin?: { agentId: string; sessionId: string } | null;
  /** Its work was merged into this branch: from the GUI, or on the site with its
   *  request, and then a user's own checkout has yet to `pull` it. Cleared when it goes on. */
  merged?: { into: string; commit: string; pull?: true } | null;
  /** The pull request (GitLab: merge request) of its branch, and the commit it was last given.
   *  `sent`: the comments the task was sent, by id. */
  request?: { service: ForgeKind; number: number; url: string; base: string; commit: string; now?: RequestNow; sent?: string[] } | null;
  /** The words its chat proposes for one. Cleared when it goes on. */
  proposal?: { title: string; body: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** How a task cycle ended. `running` until the cycle closes. */
export type CycleOutcome =
  | 'running'
  | 'handoff'
  | 'completed'
  | 'blocked'
  | 'plan'
  | 'review-pass'
  | 'review-changes'
  | 'aborted'
  | 'failed';

export interface TaskMessage {
  id: number;
  taskId: string;
  role: 'user' | 'assistant' | 'tool';
  messageType: 'chat' | 'heartbeat' | 'heartbeat_live' | 'system' | 'block' | 'tool_call' | 'yield' | 'review' | 'plan' | 'cycle';
  content: string;
  toolCallId?: string | null;
  agentId?: string | null;
  /** Identity of the agent that produced this message, captured at creation as
   *  `name · model` text (of that moment — survives later agent reconfig/rename). */
  agentLabel?: string | null;
  /** `cycle` messages only: the cycle's chat session, the agent that owns it. */
  sessionId?: string | null;
  sessionAgentId?: string | null;
  cycleRole?: 'developer' | 'planner' | 'reviewer' | null;
  cycleOutcome?: CycleOutcome | null;
  /** Notes caretaker writes: what the GUI translates `content` by (`lib/coded.ts`). */
  code?: string | null;
  params?: Record<string, string | number> | null;
  /** What a chat that coordinates passed on, which `content` holds in full: its
   *  agent's note, and the user's messages as they wrote them ('' = none). The
   *  supervisor takes permission from the second only. */
  note?: string | null;
  ownText?: string | null;
  createdAt: string;
}

export function dataDir(): string {
  return process.env.CARETAKER_HOME ?? join(homedir(), '.caretaker');
}

export function dbStoreDir(): string {
  return join(dataDir(), 'store');
}

let dbInstance: Store | null = null;

export function getDb(): Store {
  if (!dbInstance) {
    const dir = dbStoreDir();
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    dbInstance = new Store(new FolderAdapter(dir, { pretty: true }));
  }
  return dbInstance;
}

let queryQueue: Promise<any> = Promise.resolve();
let migrationPromise: Promise<void> | null = null;

/** One-time, idempotent rewrite of numeric ids to their string composites:
 *  project 3 → "3", task 17 in project 3 → "3-17". Chosen so every derived
 *  artifact name (worktrees/3-17, caretaker-task-3-17, repos/3) is
 *  byte-identical to what is already on disk — nothing moves. Runs as the
 *  first operation on the query queue, so every surface waits for it. */
async function migrateNumericIds(): Promise<void> {
  const store = getDb();
  const tasks = (await store.query('SELECT * FROM tasks')) as any[];
  const legacy = tasks.filter((t) => typeof t.id === 'number');
  for (const t of legacy) {
    const oldId = t.id as number;
    const projectId = String(t.projectId);
    const newId = `${projectId}-${oldId}`;
    await store.query(`DELETE FROM tasks WHERE id = ${oldId}`);
    await store.query(`INSERT INTO tasks ${JSON.stringify({ ...t, id: newId, projectId, seq: oldId })}`);
    await store.query(`UPDATE task_messages SET taskId = '${newId}' WHERE taskId = ${oldId}`);
  }
}

export function tryNormalizeChecklistStatus(status: any): 'pending' | 'in_progress' | 'done' | 'skipped' | null {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'completed' || s === 'complete' || s === 'done') {
    return 'done';
  }
  if (s === 'in_progress' || s === 'progress') {
    return 'in_progress';
  }
  if (s === 'skipped' || s === 'skip') {
    return 'skipped';
  }
  if (s === 'pending') {
    return 'pending';
  }
  return null;
}

/**
 * Build a task checklist from untrusted input (a tool call or a REST body).
 * Items that carry an `id` keep it, the others get a new one; order follows the
 * array. `defaultStatus` is what an item without a `status` gets — leave it
 * unset to require one on every item (a replace must not silently reset a
 * finished item to pending).
 */
export function buildChecklist(
  input: unknown,
  defaultStatus?: ChecklistItem['status'],
): { checklist: ChecklistItem[] } | { error: string } {
  if (!Array.isArray(input)) return { error: 'checklist must be an array.' };
  const checklist: ChecklistItem[] = [];
  const seen = new Set<string>();
  for (let idx = 0; idx < input.length; idx++) {
    const item = input[idx];
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    if (!text) return { error: `Checklist item ${idx + 1} has no text.` };
    const status =
      item.status === undefined || item.status === null
        ? (defaultStatus ?? null)
        : tryNormalizeChecklistStatus(item.status);
    if (!status && (item.status === undefined || item.status === null)) {
      return { error: `Checklist item "${text}" has no status. Allowed values are: pending, in_progress, done, skipped.` };
    }
    if (!status) {
      return {
        error: `Invalid checklist item status "${item.status}" for item "${text}". Allowed values are: pending, in_progress, done, skipped.`,
      };
    }
    const id = typeof item.id === 'string' && item.id ? item.id : randomUUID();
    if (seen.has(id)) return { error: `Duplicate checklist item id "${id}".` };
    seen.add(id);
    checklist.push({ id, text, status, order: idx });
  }
  return { checklist };
}

/** Ids are validated slugs/composites; anything else never matches a record.
 *  Also keeps quotes/backslashes out of interpolated queries. */
function safeId(id: string): boolean {
  // `_` is needed for Telegram session ids (`telegram_<chatId>`); it is inert in
  // both the interpolated `= '…'` SQL and a filename.
  return /^[a-z0-9][a-z0-9_-]*$/.test(id);
}

export async function runQuery(sql: string): Promise<any> {
  if (!migrationPromise) migrationPromise = migrateNumericIds();
  const op = async () => {
    await migrationPromise;
    return getDb().query(sql);
  };
  const resultPromise = queryQueue.then(op);
  queryQueue = resultPromise.catch(() => {});
  return resultPromise;
}

export async function getTaskById(id: string): Promise<Task | null> {
  if (!safeId(id)) return null;
  try {
    const taskRows = (await runQuery(`SELECT * FROM tasks WHERE id = '${id}'`)) as Task[];
    return taskRows[0] || null;
  } catch (err) {
    return null;
  }
}

export async function saveTask(task: Task): Promise<void> {
  await runQuery(`DELETE FROM tasks WHERE id = '${task.id}'`);
  await runQuery(`INSERT INTO tasks ${JSON.stringify(task)}`);
}

export async function createTask(task: Omit<Task, 'id' | 'seq' | 'createdAt' | 'updatedAt'>): Promise<Task> {
  if (!safeId(task.projectId)) throw new Error(`Invalid project id: ${task.projectId}`);
  const config = await loadConfig();
  const project = (config.projects || []).find((p) => p.id === task.projectId);
  const existing = (await runQuery(`SELECT * FROM tasks WHERE projectId = '${task.projectId}'`)) as Task[];
  const seq = Math.max(project?.nextTaskSeq ?? 0, 0, ...existing.map((t) => t.seq ?? 0)) + 1;
  const record: Task = {
    ...task,
    id: `${task.projectId}-${seq}`,
    seq,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await runQuery(`INSERT INTO tasks ${JSON.stringify(record)}`);
  if (project) {
    // ponytail: unlocked read-modify-write on nextTaskSeq; the max() over
    // existing seqs above heals races and stale-config rollbacks. Move the
    // counter into the folder DB behind runQuery's queue if it ever matters.
    project.nextTaskSeq = seq;
    await saveConfig(config);
  }
  return record;
}

/** Longest message content stored. Keeps one message well under the 1 MB an
 *  orchestrator accepts per result even fully JSON-escaped (6 bytes a char), so
 *  a paged thread can never stall on a single message. Applied at the one
 *  insert path, for every writer (agents, people, the host). */
export const MAX_MESSAGE_CHARS = 100_000;

function capContent(content: string): string {
  if (typeof content !== 'string' || content.length <= MAX_MESSAGE_CHARS) return content;
  const omitted = content.length - MAX_MESSAGE_CHARS;
  return `${content.slice(0, MAX_MESSAGE_CHARS)}\n\n[truncated: ${omitted} characters omitted]`;
}

export async function addTaskMessage(msg: Omit<TaskMessage, 'id' | 'createdAt'>): Promise<TaskMessage> {
  if (!safeId(msg.taskId)) throw new Error(`Invalid task id: ${msg.taskId}`);
  const payload = {
    ...msg,
    content: capContent(msg.content),
    id: '$auto',
    createdAt: new Date().toISOString(),
  };
  await runQuery(`INSERT INTO task_messages ${JSON.stringify(payload)}`);
  
  // Find the inserted message to get its auto-increment ID
  const messages = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${msg.taskId}'`)) as TaskMessage[];
  const created = messages[messages.length - 1];
  if (!created) {
    throw new Error('Failed to retrieve newly created task message');
  }
  return created;
}

export async function updateTaskMessageContent(
  id: number,
  content: string,
  type?: TaskMessage['messageType']
): Promise<void> {
  const cleaned = content
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .slice(0, 50000);
  if (type) {
    await runQuery(`UPDATE task_messages SET content = '${cleaned}', messageType = '${type}' WHERE id = ${id}`);
  } else {
    await runQuery(`UPDATE task_messages SET content = '${cleaned}' WHERE id = ${id}`);
  }
}

/** Who runs a cycle, once an external agent has said its model. */
export async function setCycleAgentLabel(messageId: number, label: string): Promise<void> {
  const cleaned = label.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  await runQuery(`UPDATE task_messages SET agentLabel = '${cleaned}' WHERE id = ${messageId}`);
}

/** Close a `cycle` message with its outcome. Only the outcome changes. */
export async function setCycleOutcome(messageId: number, outcome: CycleOutcome): Promise<void> {
  await runQuery(`UPDATE task_messages SET cycleOutcome = '${outcome}' WHERE id = ${messageId}`);
}

/** Called once when the scheduler boots, when no cycle can be running in this
 *  process: a set `lockedAt` or a `running` cycle is what a stop mid-cycle
 *  (crash, shutdown, kill) left behind, and the heartbeat skips locked tasks
 *  forever. Releases them, keeping `updatedAt` so the task keeps its queue
 *  place, and records one `system` message per task. Returns the task ids.
 *  ponytail: assumes one web server per CARETAKER_HOME (the scheduler's own
 *  limit); a second server booting would release the first one's live locks. */
export async function releaseInterruptedTasks(): Promise<string[]> {
  const released = new Set<string>();
  const tasks = (await runQuery(`SELECT * FROM tasks`)) as Task[];
  for (const t of tasks) {
    if (!t.lockedAt) continue;
    await saveTask({ ...t, lockedAt: null });
    released.add(t.id);
  }
  const cycles = (await runQuery(`SELECT * FROM task_messages WHERE cycleOutcome = 'running'`)) as TaskMessage[];
  for (const m of cycles) {
    await setCycleOutcome(m.id, 'aborted');
    released.add(m.taskId);
  }
  for (const taskId of released) {
    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...codedNote('task.interrupted'),
    });
  }
  return [...released];
}

/** Delete the chat session behind every `cycle` message of a task. A missing
 *  file or agent directory is not an error: the session may already be gone. */
export async function deleteTaskSessions(taskId: string): Promise<void> {
  if (!safeId(taskId)) return;
  const rows = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${taskId}'`)) as TaskMessage[];
  for (const m of rows) {
    if (m.messageType !== 'cycle' || !m.sessionId || !m.sessionAgentId) continue;
    try {
      await deleteSession(m.sessionAgentId, m.sessionId);
    } catch (err) {
      console.warn(`[store/db] failed to delete cycle session ${m.sessionId}:`, err);
    }
  }
}

// Permanently delete a task and all of its messages. Used by the delete
// action (real deletion from the store); archiving is a soft flag, not this.
export async function deleteTask(taskId: string): Promise<void> {
  if (!safeId(taskId)) return;
  await deleteTaskSessions(taskId);
  await runQuery(`DELETE FROM task_messages WHERE taskId = '${taskId}'`);
  await runQuery(`DELETE FROM tasks WHERE id = '${taskId}'`);
}

/** Per-session memory digest: cursor + rolling summary maintained by the
 *  memory sweep daemon. The whole collection is a regenerable cache — never
 *  a source of truth; deleting it costs one full re-scan.
 *  See docs/superpowers/specs/2026-08-24-memory-daemon-step1-design.md */
export interface SessionDigest {
  /** = sessionId (uuid of the JSONL session file). */
  id: string;
  agentId: string;
  /** Cursor: last processed MessageRecord.id. '' = nothing processed yet. */
  lastMessageId: string;
  /** Messages processed so far (O(1) "how many new?" check). */
  messageCount: number;
  /** Rolling summary, standalone text. '' until the first summarize call. */
  summary: string;
  /** Model that produced the current summary. '' until then. */
  model: string;
  /** Start of the last *fully caught-up* scan. INVARIANT: written only when
   *  the digest covers everything read at this timestamp; the sweep's mtime
   *  gate (skip when file mtime < scannedAt) is only sound because of that. */
  scannedAt: string;
  updatedAt: string;
}

export async function getSessionDigest(sessionId: string): Promise<SessionDigest | null> {
  if (!safeId(sessionId)) return null;
  try {
    const rows = (await runQuery(`SELECT * FROM session_digests WHERE id = '${sessionId}'`)) as SessionDigest[];
    return rows[0] || null;
  } catch {
    return null;
  }
}

export async function listSessionDigests(): Promise<SessionDigest[]> {
  try {
    return (await runQuery('SELECT * FROM session_digests')) as SessionDigest[];
  } catch {
    return [];
  }
}

export async function saveSessionDigest(d: SessionDigest): Promise<void> {
  if (!safeId(d.id)) throw new Error(`Invalid session id: ${d.id}`);
  // Delete + insert = upsert; summary goes through JSON.stringify, so quotes
  // and newlines never touch the interpolated SQL string.
  await runQuery(`DELETE FROM session_digests WHERE id = '${d.id}'`);
  await runQuery(
    `INSERT INTO session_digests ${JSON.stringify({ ...d, updatedAt: new Date().toISOString() })}`
  );
}

export async function deleteSessionDigest(sessionId: string): Promise<void> {
  if (!safeId(sessionId)) return;
  await runQuery(`DELETE FROM session_digests WHERE id = '${sessionId}'`);
}

/** One durable memory extracted by the sweep's combined call. Unlike the
 *  digests this is NOT a regenerable cache — it is the first durable store
 *  of the memory subsystem. Append-only at write time; merge/supersede/decay
 *  are the future consolidation's job.
 *  See docs/superpowers/specs/2026-08-24-memory-daemon-step2-extraction-design.md */
export interface Memory {
  /** crypto.randomUUID() — passes safeId. */
  id: string;
  /** '' = global (user/machine level). Resolved host-side, never by the model. */
  projectId: string;
  /** Semantic/episodic split: timeless knowledge vs a dated event. */
  kind: 'fact' | 'episode';
  /** Initial strength, derived from the tone of the conversation at write
   *  time (the tone is unrecoverable later). Ordinal on purpose — models
   *  calibrate numeric scales poorly. */
  importance: 'low' | 'normal' | 'high';
  title: string;
  /** Markdown, self-contained. */
  body: string;
  /** Associative base for the future read path, emitted at write time. */
  keywords: string[];
  // ─── recall accounting (step 3) — the acquired-strength signal for the
  //     future consolidation/decay; bumped ONLY by memory_read ────────────
  /** Times delivered by memory_read. Absent on pre-step-3 records = 0. */
  recallCount?: number;
  /** ISO timestamp of the last memory_read delivery. */
  lastRecalledAt?: string;
  // ─── provenance — host-side facts, never model output ─────────────────
  sourceSessionId: string;
  /** The session's agent directory — NOT a scope; mined by a future
   *  personality step. */
  sourceAgentId: string;
  /** Extraction model. */
  model: string;
  createdAt: string;
}

export async function saveMemory(m: Memory): Promise<void> {
  if (!safeId(m.id)) throw new Error(`Invalid memory id: ${m.id}`);
  // Insert-only: memories are append-only; there is deliberately no upsert.
  await runQuery(`INSERT INTO memories ${JSON.stringify(m)}`);
}

export async function listMemories(): Promise<Memory[]> {
  try {
    return (await runQuery('SELECT * FROM memories')) as Memory[];
  } catch {
    return [];
  }
}

export async function deleteMemory(id: string): Promise<void> {
  if (!safeId(id)) return;
  await runQuery(`DELETE FROM memories WHERE id = '${id}'`);
}

/** Recall event: memory_read delivered this memory to an agent. Delete +
 *  insert (saveSessionDigest pattern — the store has no UPDATE). No-op on
 *  unknown ids: a stale id in a prelude block is not an error. */
export async function bumpMemoryRecall(id: string): Promise<void> {
  if (!safeId(id)) return;
  const rows = (await runQuery(`SELECT * FROM memories WHERE id = '${id}'`)) as Memory[];
  const m = rows[0];
  if (!m) return;
  await runQuery(`DELETE FROM memories WHERE id = '${id}'`);
  await runQuery(
    `INSERT INTO memories ${JSON.stringify({
      ...m,
      recallCount: (m.recallCount ?? 0) + 1,
      lastRecalledAt: new Date().toISOString(),
    })}`
  );
}


