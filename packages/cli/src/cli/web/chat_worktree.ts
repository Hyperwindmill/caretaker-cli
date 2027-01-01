// A conversation that works in a git worktree of its own: made from the last
// commit of its folder before the first message, with the project's bootstrap
// commands, and closed when the user says so or the conversation is archived or
// deleted. Closing commits what is left and keeps the branch. Nothing is ever
// run in the user's own folder.

import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { dropAcpAgent } from '../../harness/acp_pool.js';
import { CodedError, codedError } from '../../lib/coded.js';
import { resolveProjectIdForDir } from '../../lib/project_resolve.js';
import {
  commitWip,
  ensureWorktree,
  finalizeDone,
  git,
  gitHead,
  mainCheckout,
  runBootstrap,
  runTeardown,
  slug,
  type GitHead,
} from '../../lib/task_git.js';
import { dataDir, leaveSessionWorktree, readSession, sessionsRoot } from '../../session/store.js';
import type { SessionMetaRecord, SessionWorktree } from '../../session/types.js';
import { loadAgents, loadConfig } from '../../store/json.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import { chatContainer, removeChatContainer } from './chat_container.js';
import { chatRunning, chatsChanged } from './live_chat.js';

const PREFIX = 'chat-';

const isDir = (path: string) => stat(path).then((s) => s.isDirectory(), () => false);

async function projectOf(dir: string): Promise<ProjectConfig | undefined> {
  const projects = (await loadConfig()).projects ?? [];
  const id = resolveProjectIdForDir(dir, projects);
  return projects.find((p) => p.id === id);
}

export interface OpenedWorktree {
  workingDir: string;
  worktree: SessionWorktree;
  projectId?: string;
}

/** Make the worktree of a conversation about to start in `from`. When it cannot
 *  be made ready, or is stopped, nothing of it is left. `onStep`: the command
 *  being run, or none while git works. */
export async function openWorktree(
  { agent, sessionId, title, from, signal, onStep }: {
    agent: AgentConfig;
    sessionId: string;
    title: string;
    from: string;
    signal?: AbortSignal;
    onStep?: (command?: string) => void;
  },
): Promise<OpenedWorktree> {
  const head = from ? await gitHead(from) : null;
  if (!head) throw new CodedError('error.worktreeNoRepo');
  if (!head.commit) throw new CodedError('error.worktreeNoCommit');
  onStep?.();
  const made = await ensureWorktree(from, `${PREFIX}${sessionId}`, title, `caretaker/chat-${sessionId.slice(0, 8)}-${slug(title)}`);
  const worktree: SessionWorktree = { path: made.worktreePath, branch: made.branch, from };
  const workingDir = made.agentWorkingDir;
  const project = await projectOf(from);
  try {
    // A folder git does not know of is not in the worktree.
    if (!(await isDir(workingDir))) throw new CodedError('error.worktreeNoCommit');
    const commands = (project?.bootstrapCommands ?? []).filter((c) => c.trim());
    if (commands.length > 0) {
      const container = await chatContainer(agent, sessionId, workingDir, worktree);
      try {
        await container?.setup.prepare(workingDir);
        await runBootstrap(workingDir, commands, container?.name, { signal, onCommand: onStep });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new CodedError('error.worktreeBootstrap', undefined, `\n${err instanceof Error ? err.message : String(err)}`);
      } finally {
        container?.release();
      }
    }
    signal?.throwIfAborted();
  } catch (err) {
    await release(agent, sessionId, workingDir, worktree, project);
    // No work is lost: the agent has not been there yet.
    await git(from, ['branch', '-D', worktree.branch]).catch(() => {});
    throw err;
  }
  return { workingDir, worktree, ...(project ? { projectId: project.id } : {}) };
}

/** The teardown commands, the container, then the worktree. Returns what of the
 *  teardown did not go well, which stops nothing. */
async function release(
  agent: AgentConfig,
  sessionId: string,
  workingDir: string,
  worktree: SessionWorktree,
  project: ProjectConfig | undefined,
): Promise<string[]> {
  const notes: string[] = [];
  const commands = (project?.teardownCommands ?? []).filter((c) => c.trim());
  if (commands.length > 0) {
    const container = await chatContainer(agent, sessionId, workingDir, worktree);
    try {
      await container?.setup.prepare(workingDir);
      for (const f of await runTeardown(workingDir, commands, container?.name)) {
        notes.push(`${f.command} — exit ${f.exitCode ?? 'timed out'}\n${f.output.trim()}`.trim());
      }
    } catch (err) {
      // Its container cannot be had: they are not run on the computer instead.
      notes.push(err instanceof Error ? err.message : String(err));
    } finally {
      container?.release();
    }
    if (notes.length > 0) console.warn(`[web] teardown of the worktree ${worktree.path}:\n${notes.join('\n')}`);
  }
  await removeChatContainer(sessionId);
  await finalizeDone(worktree.path);
  return notes;
}

/** Being closed: a message written meanwhile waits for it. */
const closing = new Map<string, Promise<unknown>>();
export const worktreeSettled = (sessionId: string): Promise<unknown> | undefined => closing.get(sessionId)?.catch(() => {});

export interface ClosedWorktree {
  branch: string;
  /** The teardown commands that failed, with their output. */
  notes: string[];
}

/** Commit what is left and take the worktree away; the branch stays and the
 *  conversation goes back to its folder. Null when it has none. Throws, with
 *  everything as it was, when what is left cannot be committed. */
export function closeWorktree(agentId: string, sessionId: string): Promise<ClosedWorktree | null> {
  const before = closing.get(sessionId);
  if (before) return before as Promise<ClosedWorktree | null>;
  if (chatRunning(sessionId)) return Promise.reject(new CodedError('error.worktreeBusy'));
  const done = close(agentId, sessionId).finally(() => closing.delete(sessionId));
  closing.set(sessionId, done);
  return done;
}

async function close(agentId: string, sessionId: string): Promise<ClosedWorktree | null> {
  const meta = await readSession(agentId, sessionId).then(
    (s) => s.meta,
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    },
  );
  const worktree = meta?.worktree;
  if (!worktree) return null;
  const agent = (await loadAgents()).find((a) => a.id === agentId);
  let notes: string[] = [];
  let { branch } = worktree;
  // An external agent's program is still there, in the worktree.
  dropAcpAgent(`${agentId}:${sessionId}`);
  if (await isDir(worktree.path)) {
    await onBranch(worktree)
      .then((name) => (branch = name))
      .then(() => commitWip(worktree.path, meta.title))
      .catch((err) => {
        throw new CodedError('error.worktreeCommit', undefined, `\n${err instanceof Error ? err.message : String(err)}`);
      });
    notes = await release(agent ?? ({ id: agentId } as AgentConfig), sessionId, meta.workingDir || worktree.path, worktree, await projectOf(worktree.from));
  }
  await leaveSessionWorktree(meta, branch);
  return { branch, notes };
}

/** The branch the work is on: the agent may have moved to another, or to none,
 *  whose commits would be lost with the worktree. */
async function onBranch(worktree: SessionWorktree): Promise<string> {
  const head = await gitHead(worktree.path);
  if (head?.branch || !head?.commit) return head?.branch ?? worktree.branch;
  const rescued = `${worktree.branch}-${head.commit}`;
  await git(worktree.path, ['checkout', '-B', rescued]);
  return rescued;
}

/** What the agent is told of where it works. */
export function worktreeNote({ worktree, closedBranch }: Pick<SessionMetaRecord, 'worktree' | 'closedBranch'>): string {
  if (worktree) {
    return [
      '<worktree>',
      `You work in a git worktree of this conversation, on the branch ${worktree.branch}. Work only there: the user's own folder, ${worktree.from}, is another checkout of the same repository, and what you find there must stay as it is.`,
      'When the user closes the worktree, what is not committed is committed on the branch, and the branch stays.',
      '</worktree>',
    ].join('\n');
  }
  if (closedBranch) {
    return `<worktree>\nWhat you did earlier in this conversation was in a git worktree the user has closed since: that work is on the branch ${closedBranch}, not in the working directory.\n</worktree>`;
  }
  return '';
}

/** Left by a caretaker that stopped while it was making them: no conversation
 *  has them. What is in them goes on their branch. */
export async function removeLostWorktrees(): Promise<void> {
  const root = join(dataDir(), 'worktrees');
  const made = (await readdir(root).catch(() => [])).filter((name) => name.startsWith(PREFIX));
  if (made.length === 0) return;
  const known = new Set<string>();
  for (const agentId of await readdir(sessionsRoot()).catch(() => [])) {
    for (const file of await readdir(join(sessionsRoot(), agentId)).catch(() => [])) known.add(file.replace(/\.jsonl$/, ''));
  }
  for (const name of made) {
    const sessionId = name.slice(PREFIX.length);
    // A project may be called "chat": its tasks' worktrees are not ours.
    if (!/^[0-9a-f-]{36}$/.test(sessionId) || known.has(sessionId)) continue;
    const path = join(root, name);
    try {
      if (await mainCheckout(path)) await commitWip(path, 'left unfinished');
      await finalizeDone(path);
    } catch (err) {
      console.warn(`[web] worktree ${path} left as it is:`, err);
    }
  }
}

/** For the view only. */
export function registerChatWorktrees(app: Hono): void {
  // What is checked out in a folder; with `changes`, how many files are not committed.
  app.get('/api/git/head', async (c) => {
    const dir = c.req.query('dir') ?? '';
    const head: (GitHead & { changes?: number }) | null = dir && (await isDir(dir)) ? await gitHead(dir) : null;
    if (head && c.req.query('changes')) {
      const changed = await git(dir, ['status', '--porcelain']).catch(() => '');
      head.changes = changed.split('\n').filter(Boolean).length;
    }
    return c.json({ head });
  });

  app.post('/api/chats/:agentId/:sessionId/worktree/close', async (c) => {
    try {
      const closed = await closeWorktree(c.req.param('agentId'), c.req.param('sessionId'));
      chatsChanged(true);
      return closed ? c.json(closed) : c.json(codedError('error.worktreeNone'), 404);
    } catch (err) {
      if (err instanceof CodedError) return c.json({ error: err.message, ...err.by }, 409);
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });
}
