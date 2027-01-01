// The agent's side of plans and checklists (steps.ts), two special canvases.
// A plan is a document with phases that the user approves with a button, which
// sends a message of theirs; a checklist is only its items. In both the agent
// keeps the status of each step, and the panel shows it as it changes. One
// piece of work has one or the other: the phases of a plan are its checklist.

import type { Tool } from '../harness/tools/index.js';
import { progressLine, readSteps, STEP_STATUSES, wordsOf, type StepStatus } from './steps.js';
import {
  changeCanvas,
  cleanName,
  createCanvas,
  MAX_PLAN_CHARS,
  type Canvas,
  type CanvasKind,
} from './store.js';
import {
  about,
  CANVAS_PREFIX,
  error,
  text,
  withArgs,
  type Args,
  type OwnCanvases,
} from './tool_kit.js';

const PHASE = {
  title: { type: 'string', description: 'One line: what this phase gives.' },
  details: {
    type: 'string',
    description: 'Markdown: what changes, where, and how it is checked.',
  },
};
const STATUS = { type: 'string', enum: STEP_STATUSES };
const KEPT_ID = {
  type: 'string',
  description: 'Id of the one that was there, which keeps its status. Leave it out for a new one.',
};
const IDS = { type: 'string', description: 'Id of the canvas.' };
const WHILE_YOU_WORK =
  'set one to in_progress when you start it and to done as soon as it is finished, one at a time and not all together at the end: the user follows the work there. Mark as done only what is finished and checked, and skipped what turned out not to be needed.';

export function stepTools({ sessionId, own, missing }: OwnCanvases): Tool[] {
  /** Change a plan or a checklist of this conversation. */
  const change = async (
    args: Args,
    kind: CanvasKind,
    edit: Parameters<typeof changeCanvas>[1],
    done: (canvas: Canvas) => string,
  ) => {
    const id = text(args, 'id');
    const canvas = await own(id);
    if (!canvas) return missing(id);
    if (canvas.kind !== kind) return error(`canvas "${id}" is not a ${kind}.`);
    if (canvas.approval === 'discarded')
      return error(
        'this plan was discarded. If the user wants one again, make it with plan_create.',
      );
    try {
      const next = await changeCanvas(id, edit, {
        // Something new for the user to approve.
        show: (after) => after.approval === 'waiting' && after.revision !== canvas.revision,
      });
      return next ? about(next, done(next)) : missing(id);
    } catch (err) {
      return error((err as Error).message);
    }
  };

  const planText = (args: Args): string => {
    const content = text(args, 'content').trim();
    if (content.length > MAX_PLAN_CHARS)
      throw new Error(`content is longer than ${MAX_PLAN_CHARS} characters.`);
    return content;
  };

  const create = async (args: Args, kind: CanvasKind, list: string, what: string, done: string) => {
    const name = cleanName(text(args, 'name'));
    if (!name) return error('name is required.');
    try {
      const canvas = await createCanvas({
        name,
        format: 'markdown',
        content: kind === 'plan' ? planText(args) : '',
        sessionId,
        kind,
        steps: readSteps(args[list], what),
        ...(kind === 'plan' ? { approval: 'waiting' as const } : {}),
      });
      return about(
        canvas,
        `${done} Ids: ${canvas.steps!.map((s) => `${s.id} "${s.title}"`).join(', ')}.`,
      );
    } catch (err) {
      return error((err as Error).message);
    }
  };

  const setStatus = (kind: CanvasKind, tool: string, what: string): Tool => ({
    name: `${CANVAS_PREFIX}${tool}`,
    description: `Set the status of a${what === 'item' ? 'n item of a checklist' : ` ${what} of a plan`}. While you work, ${WHILE_YOU_WORK} canvas_read gives the ids and how far they are.`,
    parameters: {
      type: 'object',
      properties: {
        id: IDS,
        [what]: { type: 'string', description: `Id of the ${what}, such as "1".` },
        status: STATUS,
      },
      required: ['id', what, 'status'],
    },
    execute: withArgs(async (args) => {
      const step = String(args[what] ?? '');
      const status = args.status as StepStatus;
      if (!STEP_STATUSES.includes(status))
        return error(`status must be one of ${STEP_STATUSES.join(', ')}.`);
      return change(
        args,
        kind,
        ({ steps = [], approval }) => {
          if (!steps.some((s) => s.id === step))
            throw new Error(
              `there is no ${what} "${step}". Ids: ${steps.map((s) => s.id).join(', ')}.`,
            );
          return {
            steps: steps.map((s) => (s.id === step ? { ...s, status } : s)),
            // The work goes on: the user said yes in the chat, not with the button.
            ...(approval === 'waiting' && status !== 'pending' ? { approval: undefined } : {}),
          };
        },
        (after) => `${what} ${step} is ${status}; ${progressLine(after.steps!)}`,
      );
    }),
  });

  return [
    {
      name: `${CANVAS_PREFIX}plan_create`,
      description: `Show the user a plan to approve, in a canvas beside the chat: a text and its phases. Use it when the user asks for a plan, or when the work is large or can be done in ways they should choose between. Look at what the work touches first, so that the plan is about what is really there.\nAfter it, end your turn with one line and wait: do not start the work, and do not repeat the plan in the chat. The user approves with a button, which sends you a message, or answers in the chat; if they ask for changes, use plan_update. Only one plan at a time waits for an answer: never make a second one in its place. Once it is approved, carry it out keeping its phases current with plan_set_phase, and make no checklist for the same work.`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short name, shown on the tab.' },
          content: {
            type: 'string',
            description:
              'Markdown, above the phases: the goal, what was found, the choices and what is left out. Do not list the phases here.',
          },
          phases: {
            type: 'array',
            description: 'In the order they are done. Each can be finished and checked on its own.',
            items: { type: 'object', properties: PHASE, required: ['title'] },
          },
        },
        required: ['name', 'phases'],
      },
      execute: withArgs((args) =>
        create(args, 'plan', 'phases', 'phase', 'Shown, waiting for approval: end your turn now.'),
      ),
    },
    {
      name: `${CANVAS_PREFIX}plan_update`,
      description:
        'Change the text or the phases of a plan. An approval covers what the user read, so after a change the plan waits for approval again: end your turn, as with plan_create. Only for what really changes the plan; for how the work is going use plan_set_phase.',
      parameters: {
        type: 'object',
        properties: {
          id: IDS,
          content: { type: 'string', description: 'The whole new text, in place of the old one.' },
          phases: {
            type: 'array',
            description: 'The whole new list: a phase left out is removed.',
            items: {
              type: 'object',
              properties: { id: KEPT_ID, ...PHASE, status: STATUS },
              required: ['title'],
            },
          },
        },
        required: ['id'],
      },
      execute: withArgs(async (args) => {
        if (args.content === undefined && args.phases === undefined)
          return error('give content, phases or both.');
        return change(
          args,
          'plan',
          (before) => {
            const content = args.content === undefined ? before.content : planText(args);
            const steps =
              args.phases === undefined
                ? (before.steps ?? [])
                : readSteps(args.phases, 'phase', before.steps);
            const same = content === before.content && wordsOf(steps) === wordsOf(before.steps);
            return { content, steps, ...(same ? {} : { approval: 'waiting' as const }) };
          },
          (after) =>
            after.approval === 'waiting'
              ? 'Updated, waiting for approval: end your turn now.'
              : 'Updated.',
        );
      }),
    },
    {
      name: `${CANVAS_PREFIX}plan_discard`,
      description:
        'Drop a plan the user no longer wants, when they say so in the chat. It stays readable, and is not carried out. To change it use plan_update instead.',
      parameters: { type: 'object', properties: { id: IDS }, required: ['id'] },
      execute: withArgs((args) =>
        change(
          args,
          'plan',
          () => ({ approval: 'discarded' }),
          () => 'Discarded.',
        ),
      ),
    },
    setStatus('plan', 'plan_set_phase', 'phase'),
    {
      name: `${CANVAS_PREFIX}checklist_create`,
      description: `Show the user a checklist beside the chat: the steps of the work you are doing, and how far you are. Use it for work of three steps or more that has no plan, or when the user asks for one; not for a short answer. It asks for no approval: go on working. While you work, keep it current with checklist_set_item: ${WHILE_YOU_WORK}`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short name, shown on the tab.' },
          items: {
            type: 'array',
            items: { type: 'string' },
            description: 'One line each, in the order they are done.',
          },
        },
        required: ['name', 'items'],
      },
      execute: withArgs((args) => create(args, 'checklist', 'items', 'item', 'Created and shown.')),
    },
    {
      name: `${CANVAS_PREFIX}checklist_update`,
      description:
        'Change the items of a checklist: add, remove, reword or reorder them. For the status alone use checklist_set_item.',
      parameters: {
        type: 'object',
        properties: {
          id: IDS,
          items: {
            type: 'array',
            description: 'The whole new list: an item left out is removed.',
            items: {
              type: 'object',
              properties: { id: KEPT_ID, text: { type: 'string' }, status: STATUS },
              required: ['text'],
            },
          },
        },
        required: ['id', 'items'],
      },
      execute: withArgs((args) =>
        change(
          args,
          'checklist',
          (before) => ({ steps: readSteps(args.items, 'item', before.steps) }),
          (after) => `Updated. Ids: ${after.steps!.map((s) => `${s.id} "${s.title}"`).join(', ')}.`,
        ),
      ),
    },
    setStatus('checklist', 'checklist_set_item', 'item'),
  ];
}
