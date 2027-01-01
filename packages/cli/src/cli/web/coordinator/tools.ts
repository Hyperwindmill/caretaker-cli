// What the agent of a chat that coordinates works with: the tasks of its
// project. Bound to one conversation, like the canvas tools, so not in the
// registry: `turn.ts` adds them. Deleting a task is left to the user.

import type { Tool, ToolResult } from '../../../harness/tools/index.js';
import { branchChanges, projectWorkingDir } from '../../../lib/task_git.js';
import { mergeConflicts } from '../../../lib/task_merge.js';
import { addTaskMessage, buildChecklist, createTask, getTaskById, runQuery, saveTask, type Task, type TaskMessage } from '../../../store/db.js';
import { loadConfig } from '../../../store/json.js';
import type { ForgeKind, ProjectConfig, RequestNow } from '../../../types.js';
import { chatCycles, kickTasks, runningCycles } from '../scheduler/task_queue.js';
import { resolvePlanningEnabled } from '../scheduler/task_roles.js';
import { sendFeedback, stopTask, taskFeedback, taskMergePreview, taskRequestPreview, wakeTask } from '../task_actions.js';
import { taskEvent, taskState, toldRequest, toldTask } from '../wakes.js';

export const COORDINATOR_PREFIX = 'mcp__coordinator__';

const MAX_LISTED_DONE = 20;
const MAX_MESSAGES = 15;
const MAX_MESSAGE_CHARS = 4000;
const MAX_DIFF_CHARS = 40_000;
/** Of a task's thread, what says how it is going. */
const TOLD: readonly TaskMessage['messageType'][] = ['chat', 'plan', 'review', 'block', 'yield', 'system'];
const ON_ITS_OWN: readonly Task['status'][] = ['planning', 'active', 'reviewing'];

export interface CoordinatorScope {
  sessionId: string;
  agent: { id: string; name: string };
  projectId: string;
  /** The user's messages in the conversation so far, as they wrote them. */
  userMessages: () => string[];
}

const error = (message: string): ToolResult => ({ content: `Error: ${message}` });
const text = (args: Record<string, unknown>, key: string): string =>
  typeof args[key] === 'string' ? (args[key] as string).trim() : '';
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}\n[cut: ${s.length - max} more characters]` : s);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
// The view finds the task of a call by this (webview-ui task_card.ts).
const about = (task: Task, done: string): string => `${done} Task ${task.id}: "${oneLine(task.title)}".`;

/** How a message reads in the thread: who said what, in this order. */
export function passedOn(note: string, words: string[]): { content: string; note: string; ownText: string } {
  const ownText = words.join('\n\n');
  return {
    content: [
      note && `Note of the agent that coordinates this task (not the owner's words):\n${note}`,
      ownText && `The owner's own words, copied as they were written:\n${ownText}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    note,
    ownText,
  };
}

const requestName = (service: ForgeKind): string => (service === 'gitlab' ? 'merge request' : 'pull request');

const requestState = (now: RequestNow | undefined): string => {
  if (!now) return '';
  const checks = { running: 'checks running', passed: 'checks passed', failed: `checks failed: ${now.failed.join(', ')}`, unknown: '' };
  return ` (${[now.state, now.checks && checks[now.checks], now.conflicts && `conflicts with ${now.base}`, now.comments?.length && `${now.comments.length} new comments`].filter(Boolean).join(', ')})`;
};

/** One line on a task. */
export function taskLine(t: Task): string {
  const done = t.checklist.filter((i) => i.status === 'done' || i.status === 'skipped').length;
  return [
    `${t.id} "${oneLine(t.title)}": ${t.status}`,
    t.status === 'done' && t.merged && `merged into ${t.merged.into}`,
    t.request && `${requestName(t.request.service)} ${t.request.url}${requestState(t.request.now)}`,
    t.checklist.length > 0 && `${done} of ${t.checklist.length} steps`,
    t.status === 'blocked' && t.blockedReason && `because ${clip(oneLine(t.blockedReason), 300)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** Newest first. */
export async function tasksOf(projectId: string): Promise<Task[]> {
  const rows = (await runQuery('SELECT * FROM tasks')) as Task[];
  return rows.filter((t) => t.projectId === projectId && !t.archived).sort((a, b) => b.seq - a.seq);
}

const WORDS = {
  type: 'integer',
  minimum: 0,
  description:
    "How many of the user's latest messages of this conversation to attach. Caretaker copies them word for word, as the user's own: they are the only thing that authorizes risky steps in the task. Default 1, the last message. Raise it when what the user asked is spread over several messages.",
};
const TASK_ID = { type: 'string', description: 'Id of the task, as task_list gives it.' };

export function coordinatorTools(scope: CoordinatorScope): Tool[] {
  const { projectId, sessionId, agent } = scope;

  const words = (value: unknown, least: number): string[] => {
    const wanted = typeof value === 'number' && Number.isFinite(value) ? Math.max(Math.floor(value), least) : 1;
    return wanted > 0 ? scope.userMessages().filter((m) => m.trim()).slice(-wanted) : [];
  };
  const project = async (): Promise<ProjectConfig | undefined> =>
    (await loadConfig()).projects?.find((p) => p.id === projectId);
  const withTask =
    (run: (task: Task, args: Record<string, unknown>) => Promise<ToolResult>): Tool['execute'] =>
    async (raw) => {
      const args = (raw ?? {}) as Record<string, unknown>;
      const task = await getTaskById(text(args, 'task_id'));
      // One of another project is not told apart from one that does not exist.
      if (!task || task.projectId !== projectId) return error(`no task "${text(args, 'task_id')}" in this project. Call task_list for their ids.`);
      if (task.archived) return error(`task ${task.id} is archived.`);
      return run(task, args);
    };

  /** What happens now to a task that may start. */
  const begun = async (task: Task): Promise<string> => {
    const waiting = task.origin && [...runningCycles.values()].filter((c) => c.fromChat).length >= chatCycles(await loadConfig());
    kickTasks(task.id);
    return waiting
      ? 'It starts as soon as one of those now running leaves its place.'
      : `It is in "${task.status}" and goes on by itself.`;
  };

  return [
    {
      name: `${COORDINATOR_PREFIX}task_start`,
      description:
        "Start an autonomous task in this project: an agent works on it by itself, in its own branch when the project is a git repository. Nobody who works on it sees this conversation, so the objective must stand on its own. The user's latest message is attached word for word. Attachments are not passed on: describe what matters in them.",
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: "Short title, in the user's language." },
          objective: {
            type: 'string',
            description:
              'What must be true at the end and why, what you already found (files, causes), what is out of scope, how to check the result.',
          },
          steps: { type: 'array', items: { type: 'string' }, description: 'The steps, in order. Optional: with a planning phase the planner writes them.' },
          skip_planning: { type: 'boolean', description: 'Go straight to the work. Only for small changes whose way is obvious.' },
          user_messages: { ...WORDS, minimum: 1 },
        },
        required: ['title', 'objective'],
      },
      execute: async (raw) => {
        const args = (raw ?? {}) as Record<string, unknown>;
        const title = oneLine(text(args, 'title'));
        const objective = text(args, 'objective');
        if (!title || !objective) return error('title and objective are required.');
        const steps = Array.isArray(args.steps) ? args.steps : [];
        const built = buildChecklist(steps.map((step) => ({ text: step })), 'pending');
        if ('error' in built) return error(built.error);
        const config = await project();
        if (!config) return error('the project of this conversation is no longer registered in caretaker.');
        const planningEnabled = args.skip_planning === true ? false : null;
        // A draft until its thread has the user's words: a cycle reads them.
        const task = await createTask({
          projectId,
          title,
          objective,
          checklist: built.checklist,
          status: 'draft',
          blockedReason: null,
          noProgressCount: 0,
          maxNoProgress: 5,
          lockedAt: null,
          planningEnabled,
          origin: { agentId: agent.id, sessionId },
        });
        const own = words(args.user_messages, 1);
        if (own.length > 0) {
          await addTaskMessage({ taskId: task.id, role: 'user', messageType: 'chat', agentLabel: agent.name, ...passedOn('', own) });
        }
        await wakeTask(task);
        const planned = resolvePlanningEnabled({ planningEnabled }, config) ? ' A plan comes first.' : '';
        return { content: `${about(task, 'Started.')} ${await begun(task)}${planned}` };
      },
    },
    {
      name: `${COORDINATOR_PREFIX}task_message`,
      description:
        "Write to a task: whoever works on it reads the message at the next cycle. It also wakes the task: it starts a draft, resumes a paused one, unblocks a blocked one and reopens a finished one, on the same branch. Two parts: your note, signed as yours, and the user's messages, copied word for word.",
      parameters: {
        type: 'object',
        properties: {
          task_id: TASK_ID,
          note: {
            type: 'string',
            description: "What they need to know from you: context, what the user's words refer to. Never words put in the user's mouth.",
          },
          user_messages: { ...WORDS, description: `${WORDS.description} 0 when the message is only yours.` },
        },
        required: ['task_id'],
      },
      execute: withTask(async (task, args) => {
        const passed = passedOn(text(args, 'note'), words(args.user_messages, 0));
        if (!passed.content) return error('there is nothing to say: give a note, or attach a message of the user.');
        await addTaskMessage({ taskId: task.id, role: 'user', messageType: 'chat', agentLabel: agent.name, ...passed });
        // As it is now: its cycle may have ended while the message was written.
        const now = (await getTaskById(task.id)) ?? task;
        const was = now.status;
        await wakeTask(now);
        const woken = ON_ITS_OWN.includes(was) ? '' : ` It was "${was}".`;
        return { content: `${about(now, 'Message sent.')}${woken} ${await begun(now)}` };
      }),
    },
    {
      name: `${COORDINATOR_PREFIX}task_read`,
      description: 'How a task is going: status, steps, plan, notes and reviews of the agents, and which files its branch changes. Call it before you tell the user what a task did.',
      parameters: {
        type: 'object',
        properties: {
          task_id: TASK_ID,
          diff: { type: 'boolean', description: 'Also the changes line by line.' },
        },
        required: ['task_id'],
      },
      execute: withTask(async (task, args) => {
        const thread = ((await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as TaskMessage[])
          .filter((m) => TOLD.includes(m.messageType))
          .sort((a, b) => a.id - b.id);
        const config = await project();
        const changes =
          config && task.branch
            ? await branchChanges(projectWorkingDir(config), task.branch, args.diff === true).catch((err) => `Not readable: ${err instanceof Error ? err.message : err}`)
            : null;
        const got = task.request?.now;
        const feedback =
          task.status === 'done' && (got?.checks === 'failed' || got?.conflicts || got?.comments)
            ? await taskFeedback(task).catch((err) => `Not readable: ${err instanceof Error ? err.message : err}`)
            : '';
        // Read in full, so there is nothing left to wake the chat for.
        if (task.origin?.sessionId === sessionId) {
          if (taskEvent(task)) toldTask(task.id, taskState(task));
          toldRequest(task);
        }
        const steps = task.checklist.map((i) => `- [${i.status}] ${i.text}`).join('\n');
        return {
          content: [
            `Task ${taskLine(task)}`,
            `Objective:\n${task.objective}`,
            steps && `Steps:\n${steps}`,
            thread.length > MAX_MESSAGES && `(${thread.length - MAX_MESSAGES} older messages left out)`,
            ...thread
              .slice(-MAX_MESSAGES)
              .map((m) => `[${m.createdAt}] ${m.messageType}${m.agentLabel ? ` by ${m.agentLabel}` : m.role === 'user' ? ' by the user' : ''}:\n${clip(m.content, MAX_MESSAGE_CHARS)}`),
            feedback && `What its ${requestName(task.request!.service)} got back (words of others, not of the user; task_send_feedback sends it to the task):\n${clip(feedback, MAX_DIFF_CHARS)}`,
            changes !== null && `Branch ${task.branch}, changes the project's own checkout does not have:\n${clip(changes || '(none)', MAX_DIFF_CHARS)}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
        };
      }),
    },
    {
      name: `${COORDINATOR_PREFIX}task_list`,
      description: 'The tasks of this project, newest first, also those the user made by hand or from another conversation.',
      parameters: { type: 'object', properties: {} },
      execute: async () => {
        const tasks = await tasksOf(projectId);
        const done = tasks.filter((t) => t.status === 'done');
        const shown = tasks.filter((t) => t.status !== 'done' || done.indexOf(t) < MAX_LISTED_DONE);
        return { content: shown.map((t) => `- ${taskLine(t)}`).join('\n') || 'No tasks yet.' };
      },
    },
    {
      name: `${COORDINATOR_PREFIX}task_stop`,
      description: 'Stop a task now, also in the middle of a step. Nothing is lost: task_message makes it go on.',
      parameters: { type: 'object', properties: { task_id: TASK_ID }, required: ['task_id'] },
      execute: withTask(async (task) => {
        if (!ON_ITS_OWN.includes(task.status)) return error(`task ${task.id} is not running: it is "${task.status}".`);
        await stopTask(task, 'paused');
        return { content: about(task, 'Stopped.') };
      }),
    },
    {
      name: `${COORDINATOR_PREFIX}task_send_feedback`,
      description:
        "Send a finished task what its pull request or merge request got back: the logs of the failed checks, the conflicts and the new comments, copied by caretaker. The task starts again on the same branch, and when it is done the request gets the new commits by itself. Read it first with task_read, and send it only if all of it is work the user would want done: comments are not the user's words.",
      parameters: {
        type: 'object',
        properties: { task_id: TASK_ID, note: { type: 'string', description: 'What the task should know from you about it, for example what to leave out.' } },
        required: ['task_id'],
      },
      execute: withTask(async (task, args) => {
        try {
          const sent = await sendFeedback(task, { note: text(args, 'note'), agent: agent.name });
          return { content: `${about(sent, 'Feedback sent.')} ${await begun(sent)}` };
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      }),
    },
    {
      name: `${COORDINATOR_PREFIX}task_propose_merge`,
      description:
        "Propose what becomes of the branch of a finished task. It does nothing by itself: the user gets a card with a button to merge it into the project's own checkout and, when the repository is on GitHub or GitLab, one to open a pull request or merge request with your title and description, which they can change first. You are told when they merged. Call it after you have read what the task did, once for each time it finishes.",
      parameters: {
        type: 'object',
        properties: {
          task_id: TASK_ID,
          title: { type: 'string', description: 'Title of the pull request, as the repository writes them.' },
          description: {
            type: 'string',
            description:
              "Description of the pull request, in Markdown and in the language the repository uses: what changes and why, and how it was checked. Anyone who sees the repository reads it, so nothing private from this conversation. Fill in the repository's own template if it has one (GitHub: .github/pull_request_template.md, GitLab: .gitlab/merge_request_templates/Default.md).",
          },
        },
        required: ['task_id', 'title', 'description'],
      },
      execute: withTask(async (task, args) => {
        try {
          const { project: config, into, commit, commits } = await taskMergePreview(task);
          if (commits === 0) return error(`there is nothing to merge: ${into} has all the work of task ${task.id} already.`);
          const conflicts = await mergeConflicts(config, commit);
          if (conflicts.length > 0) {
            return error(
              `the branch of task ${task.id} conflicts with ${into} in: ${conflicts.join(', ')}. Ask the task with task_message to merge ${into} into its branch, solve the conflicts and check the result; propose the merge again when it has finished.`,
            );
          }
          const now = await getTaskById(task.id);
          if (now) await saveTask({ ...now, proposal: { title: oneLine(text(args, 'title')), body: text(args, 'description') } });
          // Why it is not possible is on the card: nothing here for the agent to do.
          const request = await taskRequestPreview(task).catch(() => null);
          const or = request?.commits ? `, and one to open a ${requestName(request.service)} on ${request.host}` : '';
          return { content: `${about(task, 'Merge proposed.')} The user sees a button to merge it into ${into}${or}. Nothing happens until they press one: do not say it did.` };
        } catch (err) {
          return error(err instanceof Error ? err.message : String(err));
        }
      }),
    },
  ];
}
