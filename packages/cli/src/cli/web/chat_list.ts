// The conversations of every agent, each with the folder it belongs to: a
// registered project when its directory is in one, else the directory itself.

import { stat } from 'node:fs/promises';
import path from 'node:path';
import { resolveProjectIdForDir } from '../../lib/project_resolve.js';
import { projectWorkingDir } from '../../lib/task_git.js';
import { sessionHome } from '../../session/folders.js';
import { listForAgent } from '../../session/store.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';
import type { ChatFolder, SessionSummary } from 'webview-ui/bridge';

const projectKey = (id: string) => `project:${id}`;

/** The projects are all there, for the choice of a new conversation's folder. */
export async function listChats(
  agents: AgentConfig[],
  projects: ProjectConfig[],
): Promise<{ sessions: SessionSummary[]; folders: ChatFolder[] }> {
  const folders = new Map<string, ChatFolder>();
  for (const p of projects) {
    const dir = projectWorkingDir(p);
    if (dir) folders.set(projectKey(p.id), { key: projectKey(p.id), name: p.name, path: path.resolve(dir), project: true, ...(p.dockerImage?.trim() ? { dockerImage: p.dockerImage.trim() } : {}) });
  }

  const lists = await Promise.all(
    agents.map(async (agent) => {
      const out: SessionSummary[] = [];
      for (const { meta, updatedAt, archived } of await listForAgent(agent.id, { withArchived: true })) {
        const set = await sessionHome(meta, agent);
        const dir = set && path.resolve(set);
        const projectId = resolveProjectIdForDir(dir, projects);
        const folder = projectId ? projectKey(projectId) : dir;
        if (!folders.has(folder)) folders.set(folder, { key: folder, name: path.basename(dir) || dir, path: dir });
        out.push({ id: meta.id, title: meta.title, updatedAt: updatedAt.toISOString(), agentId: agent.id, dir, folder, ...(meta.coordinator !== undefined ? { coordinator: meta.coordinator } : {}), ...(meta.worktree ? { worktree: { branch: meta.worktree.branch, dir: meta.workingDir ?? meta.worktree.path } } : {}), ...(meta.leftWorktree ? { leftWorktree: { branch: meta.leftWorktree.branch } } : {}), ...(meta.closedBranch ? { closedBranch: meta.closedBranch } : {}), ...(archived ? { archived } : {}) });
      }
      return out;
    }),
  );

  const all = [...folders.values()];
  const count = (name: string) => all.filter((f) => f.name === name).length;
  const named: ChatFolder[] = await Promise.all(
    all.map(async (f) => ({
      ...f,
      // Two of the same name are told apart by the folder they are in.
      ...(!f.project && f.path && count(f.name) > 1 ? { name: path.join(path.basename(path.dirname(f.path)), f.name) } : {}),
      ...(f.path && !(await stat(f.path).then((s) => s.isDirectory(), () => false)) ? { missing: true as const } : {}),
    })),
  );
  const sessions = lists.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { sessions, folders: named };
}
