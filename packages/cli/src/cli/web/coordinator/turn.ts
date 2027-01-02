// A chat that coordinates: the agent reads the project and talks with the user,
// and every change is the work of an autonomous task. It runs under the
// planner's limits, its sub-agents too, whatever runs it. The user can turn this
// off in the middle of the conversation: then the agent has its hands again, and
// keeps the tools for the tasks it started.

import { externalExtras, isExternalRunner, type ExternalServers } from '../plugin_turn.js';
import type { RunOptions, Tool } from '../../../harness/index.js';
import { claudeCodeTaskExtras } from '../../../harness/claude_code_runner.js';
import { LOOKING_HINT } from '../../../harness/looking_command.js';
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
  staying(filterPlannerTools(tools)).filter((t) => !t.name.startsWith('mcp__task__'));
const staying = (tools: Tool[]): Tool[] => tools.filter((t) => t.name !== 'set_workspace');

export interface CoordinatorTurn {
  /** What a native agent has of its own tools, and those to coordinate. */
  tools: (own: Tool[]) => Tool[];
  servers: ExternalServers;
  /** Calls to let through without a card, as the external runners name them. */
  approved: string[];
  /** How the run is confined, given every server of ours it has; not at all when it is off. */
  run: (servers: ExternalServers) => Pick<RunOptions, 'claudeCode' | 'acp' | 'subAgents'>;
  instructions: string;
}

export async function coordinatorTurn(scope: CoordinatorScope, provider: ProviderConfig['type'], on = true): Promise<CoordinatorTurn> {
  const own = coordinatorTools(scope);
  const external = isExternalRunner(provider);
  const url = getTaskBridgeUrl();
  const limits = plannerSubAgentLimits();
  return {
    tools: (tools) => (external ? [] : [...(on ? withoutHands(tools) : staying(tools)), ...own]),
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
      if (!on) return {};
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
    instructions: await instructions(scope, on, provider === 'acp'),
  };
}

async function instructions({ projectId, sessionId }: CoordinatorScope, on: boolean, acp: boolean): Promise<string> {
  const project = (await loadConfig()).projects?.find((p) => p.id === projectId);
  const git = !!project && (!!project.repositoryUrl?.trim() || (await isGitRepo(projectWorkingDir(project))));
  const mine = (await tasksOf(projectId)).filter((t) => t.origin?.sessionId === sessionId);
  const tasks = `<tasks_of_this_conversation>
${mine.map(taskLine).join('\n') || '(none yet)'}
</tasks_of_this_conversation>`;
  if (!on) {
    return `<coordinator>
Earlier in this conversation you coordinated the work on the project "${project?.name ?? projectId}" through autonomous tasks of caretaker. The user has turned that off: now do yourself what they ask, with your own tools, and disregard what was said before about not changing files or running commands. Start a task only when they ask for one. They can turn it on again.

- The tasks already started go on. When one finishes, blocks or stops making progress caretaker wakes you: read it with task_read and tell the user; pass on with task_message what they say about it.
- ${
      git
        ? "Tasks work on their own branches, which the user merges with a button after you propose it with task_propose_merge. They do not see what you change here until it is committed, and uncommitted changes in the project's own checkout stop the merge: say so when it matters."
        : 'The project is not a git repository, so tasks work in the same folder as you: do not change the files of one that is running.'
    }
- Never say that the user approved something they did not.
</coordinator>

${tasks}`;
  }
  return `<coordinator>
In this conversation you coordinate the work on the project "${project?.name ?? projectId}". You do not do the work: you can read and search its files, but not change them nor run commands. Autonomous tasks of caretaker do it, and you start them, follow them and report on them. This holds from now on, even if you did some work yourself earlier in the conversation: the user turns it on and off.

- What only takes reading, explaining or thinking, answer yourself.${acp ? ` If you have no tool to list folders or search in files, use your shell for that. ${LOOKING_HINT} Any other command is refused.` : ''}
- What changes the project is a task. Start it with task_start without asking for permission, and tell the user in one line. Ask first only when the request can be read in ways that lead to different work.
- Separate pieces of work are separate tasks. What touches the same files goes in one task.
- Whoever works on a task sees nothing of this conversation. Look at the code first, so that the objective says what is wanted and why, where in the project, what is out of scope and how to check it.
- When the user writes about work already given to a task, even a finished one, pass it on with task_message instead of starting another. If you cannot tell which task they mean, ask.
- The user's messages are attached by caretaker, word for word. Your notes are yours: never write in the user's name, nor say that they approved something they did not.
- A blocked task waits for an answer. Read it with task_read: if the user already said it, or the project shows it, answer with task_message; otherwise put the question to the user.
- When a task you started finishes, blocks or stops making progress, caretaker wakes you with a message of its own. Until then do not wait for it nor ask about it again and again: end your turn, the user sees the state in the chat. The states at the start of this turn are below; task_list and task_read give them now.
- When a task has a pull request or merge request open, caretaker wakes you if its checks fail, if it has conflicts or if it gets comments: task_read shows them, and task_send_feedback gives them to the task.
- Say that something is done only when its status is "done", and after you have read what it did.
- ${
    git
      ? "A finished task leaves its work on its own branch. When you have read it and it is good, propose the merge with task_propose_merge: the user decides with a button, each time. Writing that they agree is not enough, and you cannot merge. A new task starts from the project's checkout as it is, so it does not see work that is not merged or not committed yet: when one piece needs another, wait for the merge before you start it, and when it needs changes that are only in the working folder, ask the user to commit them."
      : 'The project is not a git repository: tasks work straight in its folder, one at a time.'
  }
- Keep answers short: the outcome first, no account of what you did to find it.
</coordinator>

${tasks}`;
}
