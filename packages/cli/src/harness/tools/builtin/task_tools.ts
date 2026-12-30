import { codedNote } from '../../../lib/coded.js';
import { randomUUID } from 'node:crypto';
import { getDb, ChecklistItem, Project, Task, TaskMessage, getTaskById, saveTask, createTask, addTaskMessage, deleteTask, tryNormalizeChecklistStatus, buildChecklist } from '../../../store/db.js';
import { loadConfig, loadAgents } from '../../../store/json.js';
import type { Tool, ToolResult } from '../types.js';
import { discardWorktree, projectWorkingDir } from '../../../lib/task_git.js';
import { releaseTaskEnv } from '../../../cli/web/scheduler/task_teardown.js';
import { runningTasks } from '../../../cli/web/scheduler/locks.js';
import { resolveReviewEnabled, resolvePlanningEnabled, activationStatus } from '../../../cli/web/scheduler/task_roles.js';
import { filterHandoffMessages } from '../../../cli/web/scheduler/task_cycle.js';
import { completionPhase } from '@hyperwindmill/caretaker-protocol';

function ok(data: Record<string, unknown> = {}): ToolResult {
  return { content: JSON.stringify({ ok: true, ...data }) };
}

function err(msg: string): ToolResult {
  return { content: JSON.stringify({ error: msg }) };
}

export const getTaskStateTool: Tool = {
  name: 'mcp__task__task_get_state',
  description: 'Get the current state of a task: objective, checklist, recent messages, and project info.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId) || null;

    const messages = (await db.query(`SELECT * FROM task_messages WHERE taskId = '${taskId}'`)) as TaskMessage[];
    messages.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    return {
      content: JSON.stringify({
        id: task.id,
        projectId: task.projectId,
        title: task.title,
        objective: task.objective,
        checklist: task.checklist,
        status: task.status,
        archived: !!task.archived,
        blockedReason: task.blockedReason,
        noProgressCount: task.noProgressCount,
        maxNoProgress: task.maxNoProgress,
        agentId: task.agentId || null,
        plannerAgentId: task.plannerAgentId || null,
        reviewerAgentId: task.reviewerAgentId || null,
        planningEnabled: task.planningEnabled ?? null,
        reviewEnabled: task.reviewEnabled ?? null,
        sddEnabled: task.sddEnabled ?? null,
        project: project
          ? {
              name: project.name,
              workingDir: projectWorkingDir(project),
            }
          : null,
        recentMessages: filterHandoffMessages(messages).slice(-20),
      }),
    };
  },
};

export const updateChecklistItemTool: Tool = {
  name: 'mcp__task__task_update_checklist_item',
  description: 'Update the status of a checklist item.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      item_id: { type: 'string' },
      status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'skipped'] },
    },
    required: ['task_id', 'item_id', 'status'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const itemId = String(args.item_id);
    const statusInput = args.status;

    const status = tryNormalizeChecklistStatus(statusInput);
    if (!status) {
      return err(`Invalid checklist item status "${statusInput}". Allowed values are: pending, in_progress, done, skipped.`);
    }

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    const checklist = (task.checklist || []).map((item) =>
      item.id === itemId ? { ...item, status } : item,
    );

    task.checklist = checklist;
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    return ok();
  },
};

export const updateChecklistTool: Tool = {
  name: 'mcp__task__task_update_checklist',
  description: 'Replace the entire checklist of a task.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      checklist: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            text: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'skipped'] },
          },
          required: ['text', 'status'],
        },
      },
    },
    required: ['task_id', 'checklist'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    const built = buildChecklist(args.checklist);
    if ('error' in built) return err(built.error);

    task.checklist = built.checklist;
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    return ok();
  },
};

export const taskUpdateDetailsTool: Tool = {
  name: 'mcp__task__task_update_details',
  description:
    'Rewrite a task\'s title and/or objective. Omit a field to leave it unchanged. The title cannot be blank; the objective may be empty.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      title: { type: 'string' },
      objective: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const hasTitle = args.title !== undefined;
    const hasObjective = args.objective !== undefined;
    if (!hasTitle && !hasObjective) return err('Nothing to update: pass title, objective, or both.');
    if (hasTitle && typeof args.title !== 'string') return err('title must be a string.');
    if (hasObjective && typeof args.objective !== 'string') return err('objective must be a string.');

    // A blank title leaves the task unidentifiable in the list; an empty
    // objective is fine (task_create already allows one).
    const title = hasTitle ? String(args.title).trim() : null;
    if (hasTitle && !title) return err('title cannot be empty.');

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    // Capture the old values before overwriting so we can leave an audit
    // trail in the task thread. The objective is what the review gate grades
    // against (task_strategy.ts → runDoneReview interpolates task.objective),
    // so a silent rewrite would let a stalling agent move its own goalposts
    // with no trace. A system message makes the change visible to humans in
    // the web GUI — note that system messages are NOT replayed into agent
    // history (task_strategy.ts:370 filters to chat/heartbeat/tool_call/
    // review/plan), so the next-cycle agent and reviewer don't see this; it's
    // a human-visible audit trail, not an agent-visible one.
    const oldTitle = task.title;
    const oldObjective = task.objective;

    if (title !== null) task.title = title;
    if (hasObjective) task.objective = String(args.objective).trim();
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    // Record what changed in the thread. A title-only rewrite is cosmetically
    // visible but still worth logging; the objective change is the critical one.
    const changes: string[] = [];
    if (title !== null && title !== oldTitle) {
      changes.push(`Title:\n  ${oldTitle}\n  →\n  ${task.title}`);
    }
    if (hasObjective && task.objective !== oldObjective) {
      changes.push(`Objective:\n  ${oldObjective || '(empty)'}\n  →\n  ${task.objective || '(empty)'}`);
    }
    if (changes.length > 0) {
      await addTaskMessage({
        taskId,
        role: 'assistant',
        messageType: 'system',
        ...codedNote('task.edited', undefined, `\n\n${changes.join('\n\n')}`),
        agentId: null,
      });
    }

    return ok({ title: task.title, objective: task.objective });
  },
};

export const addMessageTool: Tool = {
  name: 'mcp__task__task_add_message',
  description: 'Add a message to the task thread. Use this to document what you did in this session.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      content: { type: 'string' },
    },
    required: ['task_id', 'content'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const content = String(args.content);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'chat',
      content,
      agentId: null,
    });

    // Update task updatedAt
    const task = await getTaskById(taskId);
    if (task) {
      task.updatedAt = new Date().toISOString();
      await saveTask(task);
    }

    return ok();
  },
};

export const completeTaskTool: Tool = {
  name: 'mcp__task__task_complete',
  description: 'Mark the task as done. Call it as soon as the objective is fully achieved and every checklist item is done, in the same invocation that finishes the work. Do not task_yield a finished task: it would stay active and run again.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      summary: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const summary = args.summary ? String(args.summary) : '';

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    if (task.status === 'planning') {
      return err(
        `Task ${taskId} is in the planning phase. Submit a plan with task_submit_plan before completing.`,
      );
    }

    // Git-isolated tasks enter review before finalizing — unless the review
    // gate is disabled for this task/project. Non-git tasks always finalize
    // directly (the review is git-diff based, it needs a branch to inspect).
    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    const reviewOn = resolveReviewEnabled(task, project);
    task.status = completionPhase(!!task.worktreePath && reviewOn);
    task.lockedAt = null;
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    const note = codedNote('task.completed', undefined, summary ? ` ${summary}` : '');
    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...note,
      agentId: null,
    });

    return ok();
  },
};

export const blockTaskTool: Tool = {
  name: 'mcp__task__task_block',
  description: 'Mark the task as blocked. Use when you need human input to continue.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      reason: { type: 'string' },
    },
    required: ['task_id', 'reason'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const reason = String(args.reason);

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    task.status = 'blocked';
    task.blockedReason = reason;
    task.lockedAt = null;
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'block',
      content: reason,
      agentId: null,
    });

    return ok();
  },
};

export const yieldTaskTool: Tool = {
  name: 'mcp__task__task_yield',
  description: 'End this invocation while work still REMAINS: the task stays active and the next cycle continues it. Never use it to finish — when the objective is met, call task_complete instead.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      notes: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const notes = args.notes ? String(args.notes) : '';

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    task.lockedAt = null;
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    if (notes) {
      await addTaskMessage({
        taskId,
        role: 'assistant',
        messageType: 'system',
        ...codedNote('task.yield', undefined, ` ${notes}`),
        agentId: null,
      });
    }

    // Flash-class models often yield a finished task instead of completing it.
    // Not auto-completed: a done checklist does not prove the objective is met.
    const allDone = task.checklist.length > 0 && task.checklist.every((c) => c.status === 'done');
    return ok(
      allDone
        ? { reminder: 'Every checklist item is done. If the objective is met, call task_complete now: a yielded task stays active and runs another cycle.' }
        : {},
    );
  },
};

export const projectListTool: Tool = {
  name: 'mcp__task__project_list',
  description: 'List all available projects with their IDs, names, and working directories. Call this before task_create to pick the correct project_id.',
  parameters: {
    type: 'object',
    properties: {},
  },
  execute: async (): Promise<ToolResult> => {
    const config = await loadConfig();
    const projects = [...(config.projects || [])];
    projects.sort((a, b) => a.name.localeCompare(b.name));
    // Curated projection, never the raw record: ProjectConfig carries secrets
    // (repositoryToken) that must not reach an agent's context, its prompt, or
    // the session logs — and workingDir must be the resolved effective dir,
    // which is blank in storage for a managed clone.
    return {
      content: JSON.stringify(
        projects.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          workingDir: projectWorkingDir(p),
          agentId: p.agentId,
          active: p.active,
        })),
      ),
    };
  },
};

export const taskCreateTool: Tool = {
  name: 'mcp__task__task_create',
  description: 'Create a new task in the system.',
  parameters: {
    type: 'object',
    properties: {
      project_id: { type: 'string' },
      title: { type: 'string' },
      objective: { type: 'string' },
      checklist: {
        type: 'array',
        items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      },
      start_active: { type: 'boolean' },
      agent_id: {
        type: 'string',
        description: 'Optional agent ID to assign to this task. If omitted, the project default agent is used.',
      },
      planner_agent_id: { type: 'string', description: 'Optional planner-role agent for this task.' },
      reviewer_agent_id: { type: 'string', description: 'Optional reviewer-role agent for this task.' },
      planning_enabled: { type: 'boolean', description: 'Override the project planning-phase default for this task.' },
      review_enabled: { type: 'boolean', description: 'Override the project review-gate default for this task.' },
      sdd_enabled: { type: 'boolean', description: 'Override the project SDD-mode default for this task (planner may write .md files during planning).' },
    },
    required: ['project_id', 'title', 'objective', 'checklist'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const projectId = String(args.project_id);
    const title = String(args.title);
    const objective = String(args.objective);
    const checklistInput = args.checklist as any[];
    const startActive = !!args.start_active;
    const agentId = args.agent_id ? String(args.agent_id) : null;
    const plannerAgentId = args.planner_agent_id ? String(args.planner_agent_id) : null;
    const reviewerAgentId = args.reviewer_agent_id ? String(args.reviewer_agent_id) : null;
    const planningEnabled = typeof args.planning_enabled === 'boolean' ? args.planning_enabled : null;
    const reviewEnabled = typeof args.review_enabled === 'boolean' ? args.review_enabled : null;
    const sddEnabled = typeof args.sdd_enabled === 'boolean' ? args.sdd_enabled : null;

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === projectId);
    if (!project) return err(`Project ${projectId} not found`);

    // Validate that the specified agents exist (if provided).
    const idsToValidate = [agentId, plannerAgentId, reviewerAgentId].filter(Boolean) as string[];
    if (idsToValidate.length > 0) {
      const agents = await loadAgents();
      for (const id of idsToValidate) {
        if (!agents.some((a) => a.id === id)) {
          return err(`Agent "${id}" not found. Available agents: ${agents.map((a) => a.id).join(', ') || '(none)'}`);
        }
      }
    }

    const checklist: ChecklistItem[] = checklistInput.map((item, idx) => ({
      id: randomUUID(),
      text: item.text,
      status: 'pending',
      order: idx,
    }));

    const startStatus = startActive
      ? (resolvePlanningEnabled({ planningEnabled }, project) ? 'planning' : 'active')
      : 'draft';

    const createdTask = await createTask({
      projectId,
      title,
      objective,
      checklist,
      status: startStatus,
      blockedReason: null,
      noProgressCount: 0,
      maxNoProgress: 5,
      lockedAt: null,
      agentId,
      plannerAgentId,
      reviewerAgentId,
      planningEnabled,
      reviewEnabled,
      sddEnabled,
    });

    if (startActive) {
      await addTaskMessage({
        taskId: createdTask.id,
        role: 'assistant',
        messageType: 'system',
        ...codedNote(startStatus === 'planning' ? 'task.createdPlanning' : 'task.created'),
        agentId: null,
      });
    }

    return ok({ task_id: createdTask.id });
  },
};

export const taskSearchTool: Tool = {
  name: 'mcp__task__task_search',
  description:
    'Search tasks by query matching title or objective. By default archived tasks are excluded; set include_archived to true to search them too.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string' },
      limit: { type: 'number' },
      include_archived: { type: 'boolean' },
    },
    required: ['query'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const query = String(args.query).toLowerCase();
    const limit = args.limit ? Number(args.limit) : 5;
    const includeArchived = args.include_archived === true;

    const allTasks = (await db.query(`SELECT * FROM tasks`)) as Task[];
    const filtered = includeArchived ? allTasks : allTasks.filter((t) => !t.archived);
    const matches = filtered.filter(
      (t) =>
        t.title.toLowerCase().includes(query) ||
        t.objective.toLowerCase().includes(query),
    );

    matches.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    return { content: JSON.stringify(matches.slice(0, limit)) };
  },
};

export const taskUnblockTool: Tool = {
  name: 'mcp__task__task_unblock',
  description: 'Unblock a blocked task.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      message: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const message = args.message ? String(args.message) : '';

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    if (task.status !== 'blocked') return err(`Task ${taskId} is not blocked.`);

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    task.status = await activationStatus(task, project);
    task.blockedReason = null;
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    const note = codedNote('task.unblocked', undefined, message ? `: ${message}` : '.');
    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...note,
      agentId: null,
    });

    return ok();
  },
};

export const taskActivateTool: Tool = {
  name: 'mcp__task__task_activate',
  description: 'Activate a draft task.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    if (task.status !== 'draft') return err(`Task ${taskId} is not a draft.`);

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    task.status = await activationStatus(task, project);
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...codedNote(task.status === 'planning' ? 'task.activatedPlanning' : 'task.activated'),
      agentId: null,
    });

    return ok();
  },
};

export const taskUnpauseTool: Tool = {
  name: 'mcp__task__task_unpause',
  description: 'Resume a paused task.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      message: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const db = getDb();
    const taskId = String(args.task_id);
    const message = args.message ? String(args.message) : '';

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    if (task.status !== 'paused') return err(`Task ${taskId} is not paused.`);

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    task.status = await activationStatus(task, project);
    task.noProgressCount = 0; // reset progress cap on manual unpause
    task.updatedAt = new Date().toISOString();

    await saveTask(task);

    const note = codedNote('task.unpaused', undefined, message ? `: ${message}` : '.');
    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...note,
      agentId: null,
    });

    return ok();
  },
};

export const taskDiscardWorktreeTool: Tool = {
  name: 'mcp__task__task_discard_worktree',
  description:
    'Commit any pending changes on the task branch, then remove its git worktree (the branch is kept). Use to clean up a task worktree manually when a task is done or abandoned.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);
    if (!task.worktreePath) return err(`Task ${taskId} has no active worktree`);

    // Same guard as task_delete: discarding mid-cycle would rip the worktree out
    // from under the running agent, and the critical section now pushes.
    if (task.lockedAt || runningTasks.has(`task_db_${taskId}`)) {
      return err(`Task ${taskId} is currently running (locked). Wait for it to finish or pause it first.`);
    }

    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    const repoUrl = project?.repositoryUrl?.trim();
    try {
      await discardWorktree(
        task.worktreePath,
        task.title,
        repoUrl && task.branch
          ? { branch: task.branch, url: repoUrl, token: project?.repositoryToken }
          : undefined,
        // Teardown + container removal after the push, before the worktree goes:
        // an aborted discard keeps the resources with the worktree.
        () => releaseTaskEnv(task, project),
      );
    } catch (e) {
      // The hook may have cleared dockerContainer before the failure — persist it.
      await saveTask(task);
      return err(`Discard aborted — worktree kept: ${e instanceof Error ? e.message : String(e)}`);
    }
    task.worktreePath = null;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    return ok({ branch: task.branch });
  },
};

export const taskArchiveTool: Tool = {
  name: 'mcp__task__task_archive',
  description:
    'Archive a task. Archived tasks are hidden from the default task list and excluded from the scheduler heartbeat, but remain in the store and can be unarchived.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    task.archived = true;
    // An archived task stops running: pause it so the heartbeat won't pick it up.
    if (task.status === 'active' || task.status === 'reviewing') {
      task.status = 'paused';
    }
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...codedNote('task.archived'),
      agentId: null,
    });

    return ok();
  },
};

export const taskUnarchiveTool: Tool = {
  name: 'mcp__task__task_unarchive',
  description:
    'Unarchive a previously archived task, making it visible in the default task list again. The task status is not changed — use task_activate or task_unpause to resume work.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    task.archived = false;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'system',
      ...codedNote('task.unarchived'),
      agentId: null,
    });

    return ok();
  },
};

export const taskDeleteTool: Tool = {
  name: 'mcp__task__task_delete',
  description:
    'Permanently delete a task and all of its messages from the store. This is irreversible. If the task has an active git worktree, it is discarded first (branch kept).',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    // Guard against deleting a task that is currently being processed by the
    // scheduler heartbeat. The heartbeat holds an in-process lock and a DB
    // lockedAt timestamp; deleting mid-run would cause the finally block to
    // resurrect the task as a zombie via saveTask.
    const lockKey = `task_db_${taskId}`;
    if (task.lockedAt || runningTasks.has(lockKey)) {
      return err(`Task ${taskId} is currently running (locked). Wait for it to finish or pause it first.`);
    }

    // Release the task's environment before deleting its record: teardown
    // commands (project teardownCommands), then container removal. A failure
    // message would be deleted with the task right after, so the console log
    // is the record there.
    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    await releaseTaskEnv(task, project);
    if (task.worktreePath) {
      const repoUrl = project?.repositoryUrl?.trim();
      const push =
        repoUrl && task.branch
          ? { branch: task.branch, url: repoUrl, token: project?.repositoryToken }
          : undefined;
      try {
        // No beforeRemove hook here: teardown already ran above, so the
        // retry-without-push below cannot run it twice.
        await discardWorktree(task.worktreePath, task.title, push);
      } catch {
        // A failed push must not strand the worktree on disk with no task row
        // pointing at it: drop the push and clean up. The branch stays in the
        // local clone either way.
        try {
          await discardWorktree(task.worktreePath, task.title);
        } catch {
          // Best-effort: proceed with deletion even if worktree cleanup fails.
        }
      }
    }

    await deleteTask(taskId);
    return ok();
  },
};

export const taskSetAgentTool: Tool = {
  name: 'mcp__task__task_set_agent',
  description:
    'Assign a specific agent to a task role, overriding the project default. role: developer (default, the main task agent), planner, or reviewer. Pass null or omit agent_id to clear the override and fall back to the project default.',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      agent_id: { type: 'string', description: 'The agent ID to assign, or null to clear the override.' },
      role: {
        type: 'string',
        enum: ['developer', 'planner', 'reviewer'],
        description: 'Which role to assign. Defaults to developer (the main task agent).',
      },
    },
    required: ['task_id'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const agentId = args.agent_id != null ? String(args.agent_id) : null;
    const role = args.role === 'planner' || args.role === 'reviewer' ? args.role : 'developer';

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);

    // Guard against reassigning a task that is currently running.
    const lockKey = `task_db_${taskId}`;
    if (task.lockedAt || runningTasks.has(lockKey)) {
      return err(`Task ${taskId} is currently running. Wait for it to finish or pause it first.`);
    }

    // Validate that the specified agent exists (if provided and non-null).
    if (agentId) {
      const agents = await loadAgents();
      if (!agents.some((a) => a.id === agentId)) {
        return err(`Agent "${agentId}" not found. Available agents: ${agents.map((a) => a.id).join(', ') || '(none)'}`);
      }
    }

    if (role === 'planner') task.plannerAgentId = agentId;
    else if (role === 'reviewer') task.reviewerAgentId = agentId;
    else task.agentId = agentId;

    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    return ok({ role, agentId });
  },
};

export const submitPlanTool: Tool = {
  name: 'mcp__task__task_submit_plan',
  description:
    'Submit the implementation plan for a task in the planning phase and start execution. Persists the plan to the task thread and transitions the task from planning to active. Only valid while the task status is "planning".',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string' },
      plan: { type: 'string', description: 'The full implementation plan, markdown.' },
    },
    required: ['task_id', 'plan'],
  },
  execute: async (args: any): Promise<ToolResult> => {
    const taskId = String(args.task_id);
    const plan = String(args.plan ?? '').trim();
    if (!plan) return err('Plan must not be empty.');

    const task = await getTaskById(taskId);
    if (!task) return err(`Task ${taskId} not found`);
    if (task.status !== 'planning') {
      return err(`Task ${taskId} is not in planning (status: ${task.status}).`);
    }

    await addTaskMessage({
      taskId,
      role: 'assistant',
      messageType: 'plan',
      content: plan,
      agentId: null,
    });

    task.status = 'active';
    task.noProgressCount = 0;
    task.lockedAt = null;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);

    return ok({ status: 'active' });
  },
};
