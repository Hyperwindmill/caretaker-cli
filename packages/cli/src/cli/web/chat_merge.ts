// The work on the branch of a conversation's worktree, merged into its folder or
// put in a pull request, as for a finished task (task_actions.ts): only ever a
// person's click, on what they saw. What is not committed yet is committed first.

import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Context, Hono } from 'hono';
import { CodedError } from '../../lib/coded.js';
import { git, gitHead, commitWip, projectWorkingDir } from '../../lib/task_git.js';
import { mergeBranch, previewMerge, type MergePreview, type MergeTarget } from '../../lib/task_merge.js';
import { openRequest, previewRequest, requestNow, requestTemplate, type RequestPreview, type RequestTarget, type RequestText } from '../../lib/task_request.js';
import { sessionDir } from '../../session/folders.js';
import { readSession, setSessionRequest } from '../../session/store.js';
import type { SessionMetaRecord, SessionRequest } from '../../session/types.js';
import { loadAgents } from '../../store/json.js';
import type { ProjectConfig, RequestNow } from '../../types.js';
import { betweenTurns, changesIn, projectOf } from './chat_worktree.js';
import { syncingProjects } from './scheduler/locks.js';

/** What is not committed yet goes with it. */
interface Uncommitted {
  changes: number;
}

interface Work {
  meta: SessionMetaRecord;
  messages: Awaited<ReturnType<typeof readSession>>['messages'];
  /** The conversation's folder need not be in one: it is then a project of its own. */
  project: ProjectConfig;
  branch: string;
  /** Its worktree, while it is there. */
  path?: string;
  changes: number;
}

const top = (dir: string) => git(dir, ['rev-parse', '--show-toplevel']).catch(() => '');

async function projectAt(from: string): Promise<ProjectConfig> {
  const project = await projectOf(from);
  const repo = await top(from);
  // A repository inside a project's folder is not the project's.
  if (project && repo && (await top(projectWorkingDir(project))) === repo) return project;
  return { id: '', name: basename(from), workingDir: from } as ProjectConfig;
}

/** Null when it has no worktree and the branch of the one it had is gone. */
async function workOf(agentId: string, sessionId: string): Promise<Work | null> {
  const { meta, messages } = await readSession(agentId, sessionId);
  const worktree = meta.worktree ?? meta.leftWorktree;
  if (worktree) {
    const there = await stat(worktree.path).then((s) => s.isDirectory(), () => false);
    const head = there ? await gitHead(worktree.path) : null;
    // On no branch: what was done there cannot be told by a name.
    if (head && !head.branch) throw new CodedError('error.mergeWorktreeNoBranch');
    return {
      meta,
      messages,
      project: await projectAt(worktree.from),
      branch: head?.branch ?? worktree.branch,
      ...(head ? { path: worktree.path } : {}),
      changes: head ? ((await changesIn(worktree.path)) ?? 0) : 0,
    };
  }
  const agent = (await loadAgents()).find((a) => a.id === agentId);
  const from = agent && meta.closedBranch ? await sessionDir(meta, agent) : '';
  if (!from || !(await git(from, ['rev-parse', '--verify', '--quiet', `refs/heads/${meta.closedBranch}`]).catch(() => ''))) return null;
  return { meta, messages, project: await projectAt(from), branch: meta.closedBranch!, changes: 0 };
}

const needed = async (agentId: string, sessionId: string): Promise<Work> => {
  const work = await workOf(agentId, sessionId);
  if (!work) throw new CodedError('error.worktreeNone');
  return work;
};

/** With everything committed. Refuses what the user has not seen. Returns the commit it is at. */
async function committed(work: Work, seen: { commit: string } & Uncommitted): Promise<string> {
  const dir = projectWorkingDir(work.project);
  const tip = () => git(dir, ['rev-parse', `refs/heads/${work.branch}`]);
  if ((await tip()) !== seen.commit || work.changes !== seen.changes) throw new CodedError('error.mergeChanged');
  if (!work.path || work.changes === 0) return seen.commit;
  await commitWip(work.path, work.meta.title).catch((err) => {
    throw new CodedError('error.worktreeCommit', undefined, `\n${err instanceof Error ? err.message : String(err)}`);
  });
  return tip();
}

async function locked<T>(project: ProjectConfig, fn: () => Promise<T>): Promise<T> {
  const key = project.id || projectWorkingDir(project);
  if (syncingProjects.has(key)) throw new CodedError('error.mergeBusy');
  syncingProjects.add(key);
  try {
    return await fn();
  } finally {
    syncingProjects.delete(key);
  }
}

export async function chatMergePreview(agentId: string, sessionId: string): Promise<(MergePreview & Uncommitted) | null> {
  const work = await workOf(agentId, sessionId);
  return work && { ...(await previewMerge(work.project, work.branch)), changes: work.changes };
}

export const mergeChat = (agentId: string, sessionId: string, seen: MergeTarget & Uncommitted): Promise<void> =>
  betweenTurns(sessionId, async () => {
    const work = await needed(agentId, sessionId);
    await locked(work.project, async () => mergeBranch(work.project, work.branch, { into: seen.into, commit: await committed(work, seen) }));
  });

/** The services refuse more than 65536 characters. */
const MAX_BODY = 60_000;

/** The words to begin from: what the commits say, else the agent's last answer. */
async function requestText({ meta, messages, project, branch }: Work, { base, service }: RequestPreview): Promise<RequestText> {
  const dir = projectWorkingDir(project);
  const log = (from: string) => git(dir, ['log', '--reverse', '--no-merges', '--format=%s', `${from}..refs/heads/${branch}`]);
  const subjects = (await log(`refs/remotes/origin/${base}`).catch(() => log(`refs/heads/${base}`)).catch(() => ''))
    .split('\n')
    .filter((s) => s && !s.startsWith('chore(auto): '));
  const said = messages.filter((m) => m.role === 'assistant' && m.content.trim()).at(-1)?.content;
  const text = subjects.length > 0 ? subjects.map((s) => `- ${s}`).join('\n') : said;
  const body = [text, await requestTemplate(project, branch, service)].map((s) => s?.trim()).filter(Boolean).join('\n\n');
  return { title: meta.title, body: body.slice(0, MAX_BODY) };
}

export interface ChatRequest {
  /** Null when there is nowhere to open one. */
  preview: (RequestPreview & RequestText & Uncommitted) | null;
  /** The one its branch has, as its site shows it now. */
  request?: SessionRequest & { now?: RequestNow };
}

export async function chatRequest(agentId: string, sessionId: string): Promise<ChatRequest> {
  const work = await workOf(agentId, sessionId);
  if (!work) return { preview: null };
  const preview = await previewRequest(work.project, work.branch);
  const request = work.meta.request?.branch === work.branch ? work.meta.request : undefined;
  // The link is worth having without it.
  const now = request && (await requestNow(work.project, request.number).catch(() => undefined));
  return {
    preview: preview && { ...preview, ...(await requestText(work, preview)), changes: work.changes },
    ...(request ? { request: { ...request, ...(now ? { now } : {}) } } : {}),
  };
}

export const openChatRequest = (agentId: string, sessionId: string, seen: RequestTarget & Uncommitted, text: RequestText): Promise<SessionRequest> =>
  betweenTurns(sessionId, async () => {
    const work = await needed(agentId, sessionId);
    const preview = await previewRequest(work.project, work.branch);
    if (!preview) throw new CodedError('error.requestNoRemote');
    if (preview.base !== seen.base) throw new CodedError('error.mergeChanged');
    const request = await locked(work.project, async (): Promise<SessionRequest> => {
      const commit = await committed(work, seen);
      const opened = await openRequest(work.project, work.branch, { base: seen.base, commit }, text);
      return { service: preview.service, ...opened, branch: work.branch, base: seen.base, commit };
    });
    await setSessionRequest(work.meta, request);
    return request;
  });

/** For the view only, like the tasks' own. */
export function registerChatMerge(app: Hono): void {
  const answer = async (c: Context, run: (agentId: string, sessionId: string, body: Record<string, unknown>) => Promise<unknown>) => {
    try {
      const body = c.req.method === 'POST' ? await c.req.json().catch(() => null) : null;
      return c.json(((await run(c.req.param('agentId')!, c.req.param('sessionId')!, body ?? {})) ?? null) as object | null);
    } catch (err) {
      if (err instanceof TypeError) return c.json({ error: err.message }, 400);
      if (err instanceof CodedError) return c.json({ error: err.message, ...err.by }, 409);
      return c.json({ error: err instanceof Error ? err.message : String(err) }, (err as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 409);
    }
  };
  const text = (body: Record<string, unknown>, key: string): string => {
    if (typeof body[key] !== 'string') throw new TypeError(`${key} is required`);
    return body[key];
  };
  const count = (body: Record<string, unknown>): number => (typeof body.changes === 'number' ? body.changes : 0);

  app.get('/api/chats/:agentId/:sessionId/merge', (c) => answer(c, chatMergePreview));
  app.post('/api/chats/:agentId/:sessionId/merge', (c) =>
    answer(c, async (agentId, sessionId, body) => {
      await mergeChat(agentId, sessionId, { into: text(body, 'into'), commit: text(body, 'commit'), changes: count(body) });
      return { ok: true };
    }),
  );
  app.get('/api/chats/:agentId/:sessionId/request', (c) => answer(c, chatRequest));
  app.post('/api/chats/:agentId/:sessionId/request', (c) =>
    answer(c, async (agentId, sessionId, body) => {
      const title = text(body, 'title').trim();
      if (!title) throw new TypeError('title is required');
      return openChatRequest(agentId, sessionId, { base: text(body, 'base'), commit: text(body, 'commit'), changes: count(body) }, { title, body: text(body, 'body') });
    }),
  );
}
