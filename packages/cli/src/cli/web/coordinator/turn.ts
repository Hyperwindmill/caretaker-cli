// A chat that coordinates: the agent reads the project and talks with the user,
// and every change is the work of an autonomous task. It runs under the
// planner's limits, its sub-agents too, whatever runs it.

import { externalExtras, isExternalRunner, type ExternalServers } from '../plugin_turn.js';
import type { RunOptions, Tool } from '../../../harness/index.js';
import { claudeCodeTaskExtras } from '../../../harness/claude_code_runner.js';
import { isGitRepo, projectWorkingDir } from '../../../lib/task_git.js';
import { loadConfig } from '../../../store/json.js';
import type { ProviderConfig } from '../../../types.js';
import { getTaskBridgeUrl, sessionToolsToken } from '../mcp_bridge.js';
import { filterPlannerTools, plannerSubAgentLimits } from '../scheduler/task_roles.js';
import { COORDINATOR_PREFIX, coordinatorTools, taskLine, tasksOf, type CoordinatorScope } from './tools.js';

export const COORDINATOR_SERVER = 'caretaker-coordinator';

/** Beside what the planner lacks: tools made for whoever carries out a task, and
 *  the one that would take the chat out of its project. */
const withoutHands = (tools: Tool[]): Tool[] =>
  filterPlannerTools(tools).filter((t) => !t.name.startsWith('mcp__task__') && t.name !== 'set_workspace');

export interface CoordinatorTurn {
  /** What is left of a native agent's tools, with those to coordinate. */
  tools: (own: Tool[]) => Tool[];
  servers: ExternalServers;
  /** Calls to let through without a card, as the external runners name them. */
  approved: string[];
  /** How the run is confined, given every server of ours it has. */
  run: (servers: ExternalServers) => Pick<RunOptions, 'claudeCode' | 'acp' | 'subAgents'>;
  instructions: string;
}

export async function coordinatorTurn(scope: CoordinatorScope, provider: ProviderConfig['type']): Promise<CoordinatorTurn> {
  const own = coordinatorTools(scope);
  const external = isExternalRunner(provider);
  const url = getTaskBridgeUrl();
  const limits = plannerSubAgentLimits();
  return {
    tools: (tools) => (external ? [] : [...withoutHands(tools), ...own]),
    servers:
      external && url
        ? {
            [COORDINATOR_SERVER]: {
              type: 'http',
              url,
              headers: { Authorization: `Bearer ${sessionToolsToken(COORDINATOR_SERVER, scope.agent.id, scope.sessionId, own)}` },
            },
          }
        : {},
    approved: own.map((t) => `mcp__${COORDINATOR_SERVER}__${t.name.slice(COORDINATOR_PREFIX.length)}`),
    run: (servers) => {
      const planner = claudeCodeTaskExtras({ planning: true, sdd: false });
      const ours = externalExtras(servers);
      return {
        claudeCode: {
          ...planner,
          ...ours.claudeCode,
          allowedTools: ['Read', 'Glob', 'Grep', ...(ours.claudeCode?.allowedTools ?? [])],
          // By name: what the user's own settings allow is allowed here too.
          disallowedTools: ['Bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'],
        },
        acp: { ...ours.acp, mode: 'coordinator' },
        subAgents: {
          ...limits,
          filterTools: withoutHands,
          acp: { mode: 'coordinator' },
        },
      };
    },
    instructions: await instructions(scope),
  };
}

async function instructions({ projectId, sessionId }: CoordinatorScope): Promise<string> {
  const project = (await loadConfig()).projects?.find((p) => p.id === projectId);
  const git = !!project && (!!project.repositoryUrl?.trim() || (await isGitRepo(projectWorkingDir(project))));
  const mine = (await tasksOf(projectId)).filter((t) => t.origin?.sessionId === sessionId);
  return `<coordinator>
In this conversation you coordinate the work on the project "${project?.name ?? projectId}". You do not do the work: you can read and search its files, but not change them nor run commands. Autonomous tasks of caretaker do it, and you start them, follow them and report on them.

- What only takes reading, explaining or thinking, answer yourself.
- What changes the project is a task. Start it with task_start without asking for permission, and tell the user in one line. Ask first only when the request can be read in ways that lead to different work.
- Separate pieces of work are separate tasks. What touches the same files goes in one task.
- Whoever works on a task sees nothing of this conversation. Look at the code first, so that the objective says what is wanted and why, where in the project, what is out of scope and how to check it.
- When the user writes about work already given to a task, even a finished one, pass it on with task_message instead of starting another. If you cannot tell which task they mean, ask.
- The user's messages are attached by caretaker, word for word. Your notes are yours: never write in the user's name, nor say that they approved something they did not.
- A blocked task waits for an answer. Read it with task_read: if the user already said it, or the project shows it, answer with task_message; otherwise put the question to the user.
- When a task you started finishes, blocks or stops making progress, caretaker wakes you with a message of its own. Until then do not wait for it nor ask about it again and again: end your turn, the user sees the state in the chat. The states at the start of this turn are below; task_list and task_read give them now.
- Say that something is done only when its status is "done", and after you have read what it did.
- ${
    git
      ? "A finished task leaves its work on its own branch. When you have read it and it is good, propose the merge with task_propose_merge: the user decides with a button, each time. Writing that they agree is not enough, and you cannot merge. A new task starts from the project's checkout as it is, so it does not see work that is not merged yet: when one piece needs another, wait for the merge before you start it."
      : 'The project is not a git repository: tasks work straight in its folder, one at a time.'
  }
- Keep answers short: the outcome first, no account of what you did to find it.
</coordinator>

<tasks_of_this_conversation>
${mine.map(taskLine).join('\n') || '(none yet)'}
</tasks_of_this_conversation>`;
}
