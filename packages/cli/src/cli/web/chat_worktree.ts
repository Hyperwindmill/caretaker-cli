// A conversation that works in a git worktree of its own: made from the last
// commit of its folder before the first message or a later one, or when the agent
// asks, with the project's bootstrap commands. It can go back to its folder and
// into it again; the worktree is closed when the user says so or the conversation
// is archived or deleted. Closing commits what is left and keeps the branch. Nothing is ever
// run in the user's own folder.

import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { reachableAgentDir } from '../../harness/agent_dir.js';
import { dropAcpAgent } from '../../harness/acp_pool.js';
import type { Tool, ToolContext } from '../../harness/index.js';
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
import { dataDir, enterSessionWorktree, leaveSessionWorktree, readSession, sessionsRoot } from '../../session/store.js';
import type { SessionMetaRecord, SessionWorktree } from '../../session/types.js';
import { sessionDir } from '../../session/folders.js';
import { loadAgents, loadConfig } from '../../store/json.js';
import { closeSessionTerminals } from '../../terminal/terminals.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import { chatContainer, removeChatContainer, worktreeOrigin } from './chat_container.js';
import { chatRunning, chatsChanged } from './live_chat.js';

const PREFIX = 'chat-';

const isDir = (path: string) => stat(path).then((s) => s.isDirectory(), () => false);

export async function projectOf(dir: string): Promise<ProjectConfig | undefined> {
  const projects = (await loadConfig()).projects ?? [];
  const id = resolveProjectIdForDir(dir, projects);
  return projects.find((p) => p.id === id);
}

export interface OpenedWorktree {
  workingDir: string;
  worktree: SessionWorktree;
  projectId?: string;
}

/** One made for an earlier worktree of the conversation holds its work. */
async function freeBranch(dir: string, name: string): Promise<string> {
  const taken = (branch: string) => git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
  let free = name;
  for (let n = 2; await taken(free); n++) free = `${name}-${n}`;
  return free;
}

/** Make the worktree of a conversation that works in `from`. When it cannot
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
  const made = await ensureWorktree(from, `${PREFIX}${sessionId}`, title, await freeBranch(from, `caretaker/chat-${sessionId.slice(0, 8)}-${slug(title)}`));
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
        const why = err instanceof Error ? err.message : String(err);
        throw Object.assign(new CodedError('error.worktreeBootstrap', undefined, `\n${why}`), { cause: why });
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

/** Being moved or closed: a message written meanwhile waits for it. */
const moving = new Map<string, Promise<unknown>>();
export const worktreeSettled = (sessionId: string): Promise<unknown> | undefined => moving.get(sessionId)?.catch(() => {});

/** One thing at a time, and never under a run. */
export function betweenTurns<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  if (chatRunning(sessionId)) return Promise.reject(new CodedError('error.worktreeBusy'));
  const done = (worktreeSettled(sessionId) ?? Promise.resolve()).then(fn);
  moving.set(sessionId, done);
  const settled = () => {
    if (moving.get(sessionId) === done) moving.delete(sessionId);
  };
  done.then(settled, settled);
  return done;
}

export interface ClosedWorktree {
  branch: string;
  /** The teardown commands that failed, with their output. */
  notes: string[];
}

/** Commit what is left and take the worktree away; the branch stays and the
 *  conversation goes back to its folder. Null when it has none. Throws, with
 *  everything as it was, when what is left cannot be committed. */
export const closeWorktree = (agentId: string, sessionId: string): Promise<ClosedWorktree | null> =>
  betweenTurns(sessionId, () => close(agentId, sessionId));

/** Into the worktree: the one the conversation has left when it is still there,
 *  else a new one. Called in a turn, or `betweenTurns`. */
export async function enterWorktree(
  agent: AgentConfig,
  sessionId: string,
  how: { signal?: AbortSignal; onStep?: (command?: string) => void } = {},
): Promise<OpenedWorktree> {
  const { meta } = await readSession(agent.id, sessionId);
  const { leftWorktree } = meta;
  let to: OpenedWorktree;
  if (leftWorktree && (await isDir(leftWorktree.workingDir))) {
    const { workingDir, ...worktree } = leftWorktree;
    to = { workingDir, worktree };
  } else {
    if (leftWorktree) await close(agent.id, sessionId);
    to = await openWorktree({ agent, sessionId, title: meta.title, from: await sessionDir(meta, agent), ...how });
  }
  await enterSessionWorktree(meta, to);
  chatsChanged(true);
  return to;
}

/** Back to the folder, with the worktree left as it is. Returns the folder. */
export async function leaveWorktree(agentId: string, sessionId: string): Promise<string> {
  const { meta } = await readSession(agentId, sessionId);
  if (!meta.worktree) throw new CodedError('error.worktreeNone');
  if (!(await isDir(meta.worktree.from))) throw new CodedError('error.chatFolderGone', undefined, ` ${meta.worktree.from}`);
  await leaveSessionWorktree(meta);
  chatsChanged(true);
  return meta.worktree.from;
}

export const WORKTREE_PREFIX = 'mcp__worktree__';
export const WORKTREE_POLICY = `${WORKTREE_PREFIX}*`;

/** For a native agent, bound to one conversation and to one turn of it: what runs
 *  later in the turn is already in the other place. `onMove` tells the turn. */
export function worktreeTools(
  sessionId: string,
  agent: AgentConfig,
  { onStep, onMove }: {
    onStep: (command: string | null) => void;
    onMove: (to: { workingDir: string; worktree?: SessionWorktree; guardedDir?: string }) => void;
  },
): Tool[] {
  const move = async (ctx: ToolContext, workingDir: string, worktree?: SessionWorktree) => {
    const guardedDir = worktree && (await worktreeOrigin(worktree));
    ctx.workingDir = workingDir;
    ctx.guardedDir = guardedDir;
    ctx.agentDir = await reachableAgentDir(agent.workingDir, workingDir, guardedDir);
    onMove({ workingDir, worktree, guardedDir });
  };
  const failed = (err: unknown) => {
    if (!(err instanceof CodedError)) throw err;
    return { content: `Error: ${err.cause ? `the project's bootstrap failed, so there is no worktree and you are still in the folder:\n${err.cause}` : err.message}` };
  };
  return [
    {
      name: `${WORKTREE_PREFIX}worktree_enter`,
      description:
        "Move this conversation into a git worktree of its own, on a new branch made from the last commit of its folder, or back into the one it has left. Use it when the user asks, or before changes that should not touch the user's own checkout. The project's setup commands run first, which can take minutes. What is not committed in the folder is not in the worktree. Only the user can close it.",
      parameters: { type: 'object', properties: {} },
      execute: async (_args, ctx) => {
        const { meta } = await readSession(agent.id, sessionId);
        if (meta.worktree) return { content: `You are in the worktree already: ${ctx.workingDir}, on the branch ${meta.worktree.branch}.` };
        try {
          const { workingDir, worktree } = await enterWorktree(agent, sessionId, { signal: ctx.signal, onStep: (command) => onStep(command ?? '') }).finally(() => onStep(null));
          await move(ctx, workingDir, worktree);
          const count = (await changesIn(worktree.from)) ?? 0;
          return {
            content: [
              `You now work in ${workingDir}, on the branch ${worktree.branch}. Your tools already use it: paths you saw before are in the user's own folder, ${worktree.from}, which must stay as it is.`,
              ...(count > 0 ? [`${count} file(s) not committed in that folder are not here: tell the user if the work needs them.`] : []),
            ].join('\n'),
          };
        } catch (err) {
          return failed(err);
        }
      },
    },
    {
      name: `${WORKTREE_PREFIX}worktree_leave`,
      description:
        "Move this conversation from its git worktree back to the user's own folder. The worktree and its branch stay as they are, and worktree_enter goes back to them. Use it when the user asks.",
      parameters: { type: 'object', properties: {} },
      execute: async (_args, ctx) => {
        try {
          const folder = await leaveWorktree(agent.id, sessionId);
          await move(ctx, folder);
          return { content: `You are back in the user's own folder, ${folder}. Your tools already use it. What you did in the worktree is not here.` };
        } catch (err) {
          return failed(err);
        }
      },
    },
  ];
}

/** How many files are not committed. */
export const changesIn = (dir: string): Promise<number | undefined> =>
  git(dir, ['status', '--porcelain']).then((out) => out.split('\n').filter(Boolean).length, () => undefined);

async function close(agentId: string, sessionId: string): Promise<ClosedWorktree | null> {
  const meta = await readSession(agentId, sessionId).then(
    (s) => s.meta,
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    },
  );
  const worktree = meta?.worktree ?? meta?.leftWorktree;
  if (!meta || !worktree) return null;
  const workingDir = meta.leftWorktree?.workingDir ?? (meta.workingDir || worktree.path);
  const agent = (await loadAgents()).find((a) => a.id === agentId);
  let notes: string[] = [];
  let { branch } = worktree;
  // An external agent's program is still there, in the worktree.
  dropAcpAgent(`${agentId}:${sessionId}`);
  await closeSessionTerminals(sessionId, worktree.path);
  if (await isDir(worktree.path)) {
    await onBranch(worktree)
      .then((name) => (branch = name))
      .then(() => commitWip(worktree.path, meta.title))
      .catch((err) => {
        throw new CodedError('error.worktreeCommit', undefined, `\n${err instanceof Error ? err.message : String(err)}`);
      });
    notes = await release(agent ?? ({ id: agentId } as AgentConfig), sessionId, workingDir, worktree, await projectOf(worktree.from));
  } else {
    // Removed by hand: git still holds its place.
    await git(worktree.from, ['worktree', 'prune']).catch(() => {});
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
export function worktreeNote({ worktree, leftWorktree, closedBranch }: Pick<SessionMetaRecord, 'worktree' | 'leftWorktree' | 'closedBranch'>): string {
  if (worktree) {
    return [
      '<worktree>',
      `You work in a git worktree of this conversation, on the branch ${worktree.branch}. Work only there: the user's own folder, ${worktree.from}, is another checkout of the same repository, and what you find there must stay as it is.`,
      'When the user closes the worktree, what is not committed is committed on the branch, and the branch stays.',
      '</worktree>',
    ].join('\n');
  }
  if (leftWorktree) {
    return `<worktree>\nWhat you did earlier in this conversation in its git worktree is there, in ${leftWorktree.path} on the branch ${leftWorktree.branch}, not in the working directory.\n</worktree>`;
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
    if (head && c.req.query('changes')) head.changes = (await changesIn(dir)) ?? 0;
    return c.json({ head });
  });

  const route = (name: string, run: (agentId: string, sessionId: string) => Promise<object | null>) =>
    app.post(`/api/chats/:agentId/:sessionId/worktree/${name}`, async (c) => {
      try {
        const done = await run(c.req.param('agentId'), c.req.param('sessionId'));
        chatsChanged(true);
        return done ? c.json(done) : c.json(codedError('error.worktreeNone'), 404);
      } catch (err) {
        if (err instanceof CodedError) return c.json({ error: err.message, ...err.by }, 409);
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
      }
    });
  route('close', closeWorktree);
  route('leave', (agentId, sessionId) => betweenTurns(sessionId, async () => ({ dir: await leaveWorktree(agentId, sessionId) })));
  // Only the one it has: a new one is made by the next message, which can be
  // stopped and says how it goes.
  route('enter', (agentId, sessionId) =>
    betweenTurns(sessionId, async () => {
      const agent = (await loadAgents()).find((a) => a.id === agentId);
      const { meta } = await readSession(agentId, sessionId);
      if (!agent || !meta.leftWorktree || !(await isDir(meta.leftWorktree.workingDir))) return null;
      return { dir: (await enterWorktree(agent, sessionId)).workingDir };
    }),
  );
}
