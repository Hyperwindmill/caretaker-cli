// Caretaker's API description: the project and task routes, the part of a Caretaker web
// server meant as a contract for other programs, and the only routes a remote orchestrator may
// target. A caretaker-tasks board serves the same routes over its own data.
//
// Plain ES module whose only import is its sibling phases.js, so a page can ship the two as they
// are (the caretaker-tasks board does).
// Hand-written: caretaker-cli's openapi.test.ts fails when a documented operation is not a
// route its web server registers.

import { TASK_STATUSES, CHECKLIST_STATUSES, MESSAGE_TYPES, CYCLE_ROLES, CYCLE_OUTCOMES } from './phases.js';

/** @typedef {Record<string, unknown>} Schema */

// The objects the routes answer with, as types. The schemas below are the contract; these follow
// them for TypeScript readers.
/**
 * @typedef {object} RoleFields Agents, phase gates and budget. Null inherits (task from project).
 * @property {string | null} [agentId] Developer agent.
 * @property {string | null} [plannerAgentId]
 * @property {string | null} [reviewerAgentId]
 * @property {boolean | null} [planningEnabled]
 * @property {boolean | null} [reviewEnabled]
 * @property {boolean | null} [sddEnabled]
 * @property {number | null} [maxRunSeconds]
 */
/**
 * @typedef {object} ApiChecklistItem
 * @property {string} id
 * @property {string} text
 * @property {import('./phases.js').ChecklistStatus} status
 * @property {number} order Position, from 0.
 */
/**
 * @typedef {RoleFields & {
 *   id: string, projectId: string, seq: number, title: string, objective: string,
 *   checklist: ApiChecklistItem[], status: import('./phases.js').TaskStatus, blockedReason?: string | null,
 *   noProgressCount?: number, maxNoProgress?: number, lockedAt?: string | null,
 *   branch?: string | null, worktreePath?: string | null, dockerContainer?: string | null,
 *   archived?: boolean, origin?: { agentId: string, sessionId: string } | null, createdAt: string, updatedAt: string
 * }} ApiTask A task as the routes answer it. `id` is opaque: use projectId and seq.
 */
/**
 * @typedef {object} ApiTaskMessage A message of a task thread. Ids only grow within a thread.
 * @property {number} id
 * @property {string} taskId
 * @property {'user' | 'assistant' | 'tool'} role
 * @property {import('./phases.js').MessageType} messageType
 * @property {string} content
 * @property {string | null} [agentId]
 * @property {string | null} [agentLabel]
 * @property {string | null} [sessionId]
 * @property {string | null} [sessionAgentId]
 * @property {import('./phases.js').CycleRole | null} [cycleRole]
 * @property {import('./phases.js').CycleOutcome | null} [cycleOutcome]
 * @property {string | null} [code]
 * @property {Record<string, string | number> | null} [params]
 * @property {string | null} [note]
 * @property {string | null} [ownText]
 * @property {string} createdAt
 */
/**
 * @typedef {RoleFields & {
 *   id: string, name: string, description?: string, workingDir?: string, active?: boolean,
 *   bootstrapCommands?: string[] | null, teardownCommands?: string[] | null,
 *   dockerImage?: string | null, repositoryUrl?: string | null, repositoryToken?: string | null
 * }} ApiProject A project as the routes answer it. `id` is a slug chosen at creation.
 */

/** @param {string} name @returns {Schema} */
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
/** @param {Schema} schema */
const json = (schema) => ({ content: { 'application/json': { schema } } });
/** @param {string} description @param {Schema} [schema] */
const res = (description, schema = ref('Ok')) => ({ description, ...json(schema) });
/** @param {string} description */
const errorRes = (description) => res(description, ref('Error'));
/** @param {Schema} schema */
const body = (schema) => ({ required: true, ...json(schema) });
/** @param {string} type @param {string} [description] @returns {Schema} */
const nullable = (type, description) => ({
  type: [type, 'null'],
  ...(description ? { description } : {}),
});
/** @param {string} what */
const idParam = (what) => ({
  name: 'id',
  in: 'path',
  required: true,
  description: `${what} id.`,
  schema: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' },
});

const TRI_STATE = 'true/false overrides the project; null inherits from it.';
const RUNNING = errorRes('The task is running. Pause it or wait for the cycle to end.');
const NOT_FOUND = errorRes('No task with this id.');

const checklistStatus = {
  type: 'string',
  enum: CHECKLIST_STATUSES,
};

const roleFields = {
  agentId: nullable('string', 'Developer agent. Null falls back to the project, then to the first agent.'),
  plannerAgentId: nullable('string', 'Planner agent. Null falls back to the developer.'),
  reviewerAgentId: nullable('string', 'Reviewer agent. Null falls back to the developer.'),
  planningEnabled: nullable('boolean', `Planning phase before execution. ${TRI_STATE}`),
  reviewEnabled: nullable('boolean', `Review gate before done. ${TRI_STATE}`),
  sddEnabled: nullable('boolean', `Let the planner write markdown documents. ${TRI_STATE}`),
  maxRunSeconds: nullable('number', 'Wall-clock budget of one cycle, in seconds. Null inherits.'),
};

/** @type {Record<string, Schema>} */
export const schemas = {
  Ok: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', const: true } } },
  Error: {
    type: 'object',
    required: ['error'],
    properties: { ok: { type: 'boolean', const: false }, error: { type: 'string' } },
  },
  ChecklistItem: {
    type: 'object',
    required: ['id', 'text', 'status', 'order'],
    properties: {
      id: { type: 'string' },
      text: { type: 'string' },
      status: checklistStatus,
      order: { type: 'integer', description: 'Position in the checklist, from 0.' },
    },
  },
  ChecklistItemInput: {
    type: 'object',
    required: ['text'],
    properties: {
      id: { type: 'string', description: 'Keep this id. Omit it to get a new one.' },
      text: { type: 'string', minLength: 1 },
      status: {
        ...checklistStatus,
        description: 'Optional when creating a task (defaults to pending). Required when replacing a checklist.',
      },
    },
  },
  Task: {
    type: 'object',
    required: ['id', 'projectId', 'seq', 'title', 'objective', 'checklist', 'status', 'createdAt', 'updatedAt'],
    properties: {
      id: { type: 'string', description: 'Opaque. Do not parse it; use projectId and seq.' },
      projectId: { type: 'string' },
      seq: { type: 'integer', description: 'Per-project sequence number, never reused.' },
      title: { type: 'string' },
      objective: { type: 'string' },
      checklist: { type: 'array', items: ref('ChecklistItem') },
      status: {
        type: 'string',
        enum: TASK_STATUSES,
        description:
          'planning, active and reviewing are advanced by the scheduler. blocked needs a person: see blockedReason.',
      },
      blockedReason: nullable('string', 'Why the task is blocked. Null otherwise.'),
      noProgressCount: { type: 'integer' },
      maxNoProgress: { type: 'integer' },
      lockedAt: nullable('string', 'Set while a cycle is running.'),
      branch: nullable('string', 'Git branch holding the task work, for projects in a git repository.'),
      worktreePath: nullable('string', 'Null once the worktree is removed (done or discarded).'),
      dockerContainer: nullable('string'),
      archived: { type: 'boolean' },
      origin: {
        type: ['object', 'null'],
        description: 'The conversation that started it, when a chat that coordinates tasks did.',
        properties: { agentId: { type: 'string' }, sessionId: { type: 'string' } },
      },
      ...roleFields,
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },
  TaskMessage: {
    type: 'object',
    required: ['id', 'taskId', 'role', 'messageType', 'content', 'createdAt'],
    properties: {
      id: { type: 'integer' },
      taskId: { type: 'string' },
      role: { type: 'string', enum: ['user', 'assistant', 'tool'] },
      messageType: {
        type: 'string',
        enum: MESSAGE_TYPES,
        description:
          'chat: a note from a person or an agent handoff. plan / review: the planner and reviewer output. block: why the task was blocked. cycle: one autonomous run (see cycleRole and cycleOutcome). system: an audit note.',
      },
      content: { type: 'string' },
      agentId: nullable('string'),
      agentLabel: nullable('string', '"name · model" of the agent that produced the message, as it was then.'),
      sessionId: nullable('string', 'cycle messages: the session recording the run.'),
      sessionAgentId: nullable('string'),
      cycleRole: { type: ['string', 'null'], enum: [...CYCLE_ROLES, null] },
      cycleOutcome: {
        type: ['string', 'null'],
        enum: [...CYCLE_OUTCOMES, null],
        description: 'running until the cycle closes.',
      },
      code: nullable(
        'string',
        'On a note written by caretaker itself: which note it is, for a client that shows it in another language. The English text stays in content and may go on after it.',
      ),
      params: { type: ['object', 'null'], description: 'The values in that text.' },
      note: nullable('string', 'On a message passed on by a chat that coordinates tasks: what its agent wrote. content holds both parts.'),
      ownText: nullable('string', "On the same message: the user's own messages, as they wrote them. Empty when there are none."),
      createdAt: { type: 'string', format: 'date-time' },
    },
  },
  Project: {
    type: 'object',
    required: ['id', 'name'],
    properties: {
      id: { type: 'string', description: 'Slug chosen at creation, immutable.' },
      name: { type: 'string' },
      description: { type: 'string' },
      workingDir: { type: 'string', description: 'Blank for a remote-backed project using a managed clone.' },
      active: { type: 'boolean' },
      ...roleFields,
      bootstrapCommands: {
        type: ['array', 'null'],
        items: { type: 'string' },
        description: 'Run once in a new task worktree, each in its own shell.',
      },
      teardownCommands: {
        type: ['array', 'null'],
        items: { type: 'string' },
        description: 'Run once, before a task worktree is removed, each in its own shell. Failures never block.',
      },
      dockerImage: nullable('string', 'Image reference, or a Dockerfile path, isolating the task runs.'),
      repositoryUrl: nullable('string', 'HTTPS URL without credentials.'),
      repositoryToken: nullable('string', 'Write-only in practice: read back as an encrypted value.'),
    },
  },
  ProjectInput: {
    type: 'object',
    required: ['id', 'name'],
    properties: {
      id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' },
      name: { type: 'string' },
      description: { type: 'string' },
      workingDir: { type: 'string' },
      ...roleFields,
      bootstrapCommands: { type: 'array', items: { type: 'string' } },
      teardownCommands: { type: 'array', items: { type: 'string' } },
      dockerImage: { type: 'string' },
      repositoryUrl: { type: 'string' },
      repositoryToken: { type: 'string' },
    },
  },
  TaskInput: {
    type: 'object',
    required: ['title', 'objective'],
    properties: {
      title: { type: 'string' },
      objective: { type: 'string' },
      checklist: { type: 'array', items: ref('ChecklistItemInput') },
      startActive: {
        type: 'boolean',
        description: 'true starts the task at once (planning, or active when planning is off). Default: draft.',
      },
      ...roleFields,
    },
  },
};

const task = [idParam('Task')];
const project = [idParam('Project')];

/** The documented operations, by path template. @type {Record<string, Record<string, any>>} */
export const paths = {
  '/api/projects': {
    get: {
      tags: ['Projects'],
      summary: 'List projects',
      responses: { 200: res('The configured projects.', { type: 'array', items: ref('Project') }) },
    },
    post: {
      tags: ['Projects'],
      summary: 'Create a project',
      requestBody: body(ref('ProjectInput')),
      responses: {
        200: res('Created.'),
        400: errorRes('Invalid or duplicate id, or a repository URL that is not credential-free HTTPS.'),
      },
    },
  },
  '/api/projects/{id}': {
    delete: {
      tags: ['Projects'],
      summary: 'Delete a project with its tasks',
      description:
        'Removes the project, every task and message in it, and its managed repository clone. A working directory you chose is never touched.',
      parameters: project,
      responses: { 200: res('Deleted.'), 400: errorRes('Invalid id.') },
    },
  },
  '/api/projects/{id}/sync': {
    post: {
      tags: ['Projects'],
      summary: 'Clone or pull the project repository',
      description: 'Progress is streamed as newline-delimited JSON; a failure arrives as a line with step "error".',
      parameters: project,
      responses: {
        200: {
          description: 'Progress lines.',
          content: { 'application/x-ndjson': { schema: { type: 'object', properties: { step: { type: 'string' } } } } },
        },
        400: errorRes('Invalid id, or the project has no repository URL.'),
        404: errorRes('No project with this id.'),
        409: errorRes('A sync is already running.'),
      },
    },
  },
  '/api/projects/{id}/repo-status': {
    get: {
      tags: ['Projects'],
      summary: 'State of the project repository on disk',
      parameters: project,
      responses: {
        200: res('Derived at request time, never stored.', {
          type: 'object',
          required: ['state'],
          properties: { state: { type: 'string' } },
          additionalProperties: true,
        }),
        400: errorRes('Invalid id, or the project has no repository URL.'),
        404: errorRes('No project with this id.'),
      },
    },
  },
  '/api/projects/{id}/tasks': {
    get: {
      tags: ['Tasks'],
      summary: 'List the tasks of a project',
      description:
        'An unknown project answers an empty list. Without `after` and `limit` every task comes back, in storage order. With either, tasks come ordered by `seq`: page with `limit` and pass the `seq` of the last task received as `after`; a page shorter than `limit` is the end.',
      parameters: [
        ...project,
        {
          name: 'archived',
          in: 'query',
          description: 'true includes archived tasks.',
          schema: { type: 'string', enum: ['true'] },
        },
        {
          name: 'after',
          in: 'query',
          required: false,
          description: 'Return only tasks with a seq greater than this one.',
          schema: { type: 'integer', minimum: 0 },
        },
        {
          name: 'limit',
          in: 'query',
          required: false,
          description: 'At most this many tasks.',
          schema: { type: 'integer', minimum: 1, maximum: 500 },
        },
      ],
      responses: {
        200: res('Tasks, with status, checklist and blockedReason.', { type: 'array', items: ref('Task') }),
        400: errorRes('`after` or `limit` is not a valid integer, or `limit` is outside 1..500.'),
      },
    },
    post: {
      tags: ['Tasks'],
      summary: 'Create a task',
      description: 'Tasks advance only while a web server process is running.',
      parameters: project,
      requestBody: body(ref('TaskInput')),
      responses: {
        200: res('The created task, with its id and the ids of its checklist items.', {
          type: 'object',
          required: ['ok', 'task'],
          properties: { ok: { type: 'boolean', const: true }, task: ref('Task') },
        }),
        400: errorRes('Unknown agent id, or an invalid checklist.'),
      },
    },
  },
  '/api/tasks/{id}': {
    patch: {
      tags: ['Tasks'],
      summary: 'Change the title or the objective',
      description: 'An absent key is left unchanged. The next cycle reads the new text; a running one is not interrupted.',
      parameters: task,
      requestBody: body({
        type: 'object',
        minProperties: 1,
        properties: { title: { type: 'string', minLength: 1 }, objective: { type: 'string' } },
      }),
      responses: {
        200: res('The stored values.', {
          type: 'object',
          properties: { ok: { type: 'boolean', const: true }, title: { type: 'string' }, objective: { type: 'string' } },
        }),
        400: errorRes('Nothing to update, a wrong type, or a blank title.'),
        404: NOT_FOUND,
      },
    },
    delete: {
      tags: ['Tasks'],
      summary: 'Delete a task and its messages',
      description: 'Permanent. The worktree is removed; the branch is pushed first when the project has a repository.',
      parameters: task,
      responses: { 200: res('Deleted.'), 404: NOT_FOUND, 409: RUNNING },
    },
  },
  '/api/tasks/{id}/messages': {
    get: {
      tags: ['Tasks'],
      summary: 'Read the task thread',
      description:
        'Oldest first (by message id). An unknown task answers an empty list. Without `after` and `limit` the whole thread comes back. To read a long thread in bounded responses, page with `limit` and pass the id of the last message received as `after`; a page shorter than `limit` is the end. To follow a thread, keep the last id and ask only for what came `after` it.',
      parameters: [
        ...task,
        {
          name: 'after',
          in: 'query',
          required: false,
          description: 'Return only messages with an id greater than this one.',
          schema: { type: 'integer', minimum: 0 },
        },
        {
          name: 'limit',
          in: 'query',
          required: false,
          description: 'At most this many messages.',
          schema: { type: 'integer', minimum: 1, maximum: 500 },
        },
      ],
      responses: {
        200: res('Messages.', { type: 'array', items: ref('TaskMessage') }),
        400: errorRes('`after` or `limit` is not a valid integer, or `limit` is outside 1..500.'),
      },
    },
    post: {
      tags: ['Tasks'],
      summary: 'Send a message to the task',
      description:
        'Stored as a chat message from a person, read by the agent on its next cycle. It also reactivates the task whatever its status — paused, blocked and done included — so read the status first if that is not wanted.',
      parameters: task,
      requestBody: body({ type: 'object', required: ['content'], properties: { content: { type: 'string' } } }),
      responses: { 200: res('Stored.') },
    },
  },
  '/api/tasks/{id}/status': {
    post: {
      tags: ['Tasks'],
      summary: 'Pause, block or reactivate a task',
      description:
        '"active" reactivates: the task goes to planning when planning is on and no plan exists yet, otherwise to active, and blockedReason is cleared. Any other status is stored as given and aborts the cycle in flight. An unknown task still answers ok.',
      parameters: task,
      requestBody: body({
        type: 'object',
        required: ['status'],
        properties: { status: { type: 'string', enum: ['active', 'paused', 'blocked', 'draft', 'done'] } },
      }),
      responses: { 200: res('Applied.') },
    },
  },
  '/api/tasks/{id}/checklist': {
    put: {
      tags: ['Tasks'],
      summary: 'Replace the checklist',
      description: 'Items with an id keep it, the others get a new one. Order follows the array. Every item needs a status.',
      parameters: task,
      requestBody: body({
        type: 'object',
        required: ['checklist'],
        properties: { checklist: { type: 'array', items: ref('ChecklistItemInput') } },
      }),
      responses: {
        200: res('The stored checklist.', {
          type: 'object',
          required: ['ok', 'checklist'],
          properties: { ok: { type: 'boolean', const: true }, checklist: { type: 'array', items: ref('ChecklistItem') } },
        }),
        400: errorRes('Blank text, a missing or unknown status, or a duplicate id.'),
        404: NOT_FOUND,
      },
    },
  },
  '/api/tasks/{id}/checklist-item': {
    post: {
      tags: ['Tasks'],
      summary: 'Set the status of one checklist item',
      description: 'An unknown task or item still answers ok and changes nothing.',
      parameters: task,
      requestBody: body({
        type: 'object',
        required: ['itemId', 'status'],
        properties: { itemId: { type: 'string' }, status: checklistStatus },
      }),
      responses: { 200: res('Applied.'), 400: errorRes('Unknown status.') },
    },
  },
  '/api/tasks/{id}/agent': {
    patch: {
      tags: ['Tasks'],
      summary: 'Assign the agent of a role',
      parameters: task,
      requestBody: body({
        type: 'object',
        properties: {
          agentId: nullable('string', 'Null clears the override.'),
          role: { type: 'string', enum: ['developer', 'planner', 'reviewer'], default: 'developer' },
        },
      }),
      responses: {
        200: res('The assignment.', {
          type: 'object',
          properties: { ok: { type: 'boolean', const: true }, role: { type: 'string' }, agentId: nullable('string') },
        }),
        400: errorRes('Unknown agent id.'),
        404: NOT_FOUND,
        409: RUNNING,
      },
    },
  },
  '/api/tasks/{id}/flags': {
    patch: {
      tags: ['Tasks'],
      summary: 'Set the phase gates and the time budget',
      description: 'An absent key is left unchanged; null goes back to inheriting from the project.',
      parameters: task,
      requestBody: body({
        type: 'object',
        properties: {
          planningEnabled: roleFields.planningEnabled,
          reviewEnabled: roleFields.reviewEnabled,
          sddEnabled: roleFields.sddEnabled,
          maxRunSeconds: roleFields.maxRunSeconds,
        },
      }),
      responses: { 200: res('The stored values.', { type: 'object', additionalProperties: true }), 404: NOT_FOUND },
    },
  },
  '/api/tasks/{id}/archive': {
    post: {
      tags: ['Tasks'],
      summary: 'Archive a task',
      description: 'Hidden from the default list and skipped by the scheduler. An active or reviewing task is paused.',
      parameters: task,
      responses: { 200: res('Archived.'), 404: NOT_FOUND },
    },
  },
  '/api/tasks/{id}/unarchive': {
    post: {
      tags: ['Tasks'],
      summary: 'Unarchive a task',
      parameters: task,
      responses: { 200: res('Unarchived.'), 404: NOT_FOUND },
    },
  },
  '/api/tasks/{id}/discard-worktree': {
    post: {
      tags: ['Tasks'],
      summary: 'Remove the task worktree, keeping the branch',
      description: 'The branch is pushed first when the project has a repository; a failed push keeps the worktree.',
      parameters: task,
      responses: {
        200: res('Removed.', {
          type: 'object',
          properties: { ok: { type: 'boolean', const: true }, branch: nullable('string') },
        }),
        400: errorRes('The task has no worktree.'),
        404: NOT_FOUND,
        409: RUNNING,
        500: errorRes('The push failed; the worktree is kept.'),
      },
    },
  },
};

/**
 * The whole document (OpenAPI 3.1), carrying the server's version.
 * @param {string} version
 * @returns {Record<string, any>}
 */
export function openApiDocument(version) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Caretaker API',
      version,
      description:
        'Projects and autonomous tasks of a Caretaker web server.\n\nOn the API port every request needs `Authorization: Bearer <token>`; create a token in Settings → API. The main port serves the same routes without authentication and is meant for the local GUI.',
    },
    servers: [{ url: '/', description: 'The server this document was loaded from.' }],
    tags: [{ name: 'Projects' }, { name: 'Tasks' }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: 'An API token (`ctk_…`). Not needed on the main port.' },
      },
      schemas,
    },
    paths,
  };
}

/**
 * Whether method + pathname is a documented operation ({param} = exactly one non-empty
 * segment), or GET /api/openapi.json, so a client can read the contract through the same
 * channel. Pathname only: a query string never matches. The executor's allowlist for messages.
 * @param {string} method
 * @param {string} pathname
 * @param {Record<string, Record<string, unknown>>} [documented] Defaults to `paths`.
 * @returns {boolean}
 */
export function isDocumentedRoute(method, pathname, documented = paths) {
  if (!pathname || pathname.includes('?')) return false;
  const m = String(method).toLowerCase();
  if (m === 'get' && pathname === '/api/openapi.json') return true;
  const segs = pathname.split('/');
  return Object.entries(documented || {}).some(([template, ops]) => {
    if (!Object.prototype.hasOwnProperty.call(ops, m)) return false;
    const t = template.split('/');
    return t.length === segs.length && t.every((part, i) => (part.startsWith('{') && part.endsWith('}') ? segs[i].length > 0 : part === segs[i]));
  });
}
