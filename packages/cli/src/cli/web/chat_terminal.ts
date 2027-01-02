// A terminal for a conversation: where its agent works, in its container when
// the agent's commands run in one.

import { sessionDir } from '../../session/folders.js';
import { readSession } from '../../session/store.js';
import { openTerminal, type TerminalSummary } from '../../terminal/terminals.js';
import type { AgentConfig } from '../../types.js';
import { chatContainer } from './chat_container.js';

export async function openChatTerminal(agent: AgentConfig, sessionId: string): Promise<TerminalSummary> {
  const { meta } = await readSession(agent.id, sessionId);
  const dir = (await sessionDir(meta, agent)) || process.cwd();
  const container = await chatContainer(agent, sessionId, dir, meta.worktree);
  return openTerminal(sessionId, dir, undefined, container && { name: container.name, prepare: () => container.setup.prepare(dir), release: container.release });
}
