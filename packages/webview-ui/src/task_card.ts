// The tasks of a chat that coordinates, in the view. Pure, no React.

import type { FinishedTask, OpenTask } from './bridge.js';
import type { ChatItem } from './chat_state.js';
import { unwrappedTool } from './mcp_wrapper.js';

export type TaskAction = 'start' | 'message' | 'stop' | 'merge';

/** As native agents name it (`mcp__coordinator__task_start`), external ones
 *  (`mcp__caretaker-coordinator__task_start`), or an agent's own way. */
const TOOL = /coordinator.*?task_(start|message|stop|propose_merge|send_feedback)\b/;

export interface TaskCall {
  action: TaskAction;
  /** null while the call runs. */
  id: string | null;
  /** The title at that time. */
  title: string;
}

/** What a tool call did to a task, or null: another tool, or a refused call. */
export function taskCall(item: Extract<ChatItem, { kind: 'tool' }>): TaskCall | null {
  item = unwrappedTool(item);
  const name = TOOL.exec(item.name)?.[1];
  if (!name) return null;
  const action = (name === 'propose_merge' ? 'merge' : name === 'send_feedback' ? 'message' : name) as TaskAction;
  if (item.result === null) {
    const title = (item.args as { title?: unknown } | null)?.title;
    return { action, id: null, title: typeof title === 'string' ? title : '' };
  }
  const about = /Task ([a-z0-9][a-z0-9_-]*): "(.*?)"\./.exec(item.result);
  return about ? { action, id: about[1]!, title: about[2]! } : null;
}

/** What the cards know of the tasks now. */
export interface TaskCards {
  tasks: readonly OpenTask[];
  /** Those that are done. */
  finished: readonly FinishedTask[];
  open: (taskId: string) => void;
}

export type TaskNow = Pick<OpenTask, 'title' | 'status' | 'mark' | 'reason' | 'steps' | 'stepsDone'> & Pick<FinishedTask, 'merged' | 'pull' | 'request'>;

/** How the task of a call is going; null when it was archived or deleted. */
export function taskNow(call: TaskCall, { tasks, finished }: Pick<TaskCards, 'tasks' | 'finished'>): TaskNow | null {
  const open = tasks.find((t) => t.id === call.id);
  if (open) return open;
  const done = finished.find((t) => t.id === call.id);
  return done ? { title: call.title, status: 'done', steps: 0, stepsDone: 0, ...(done.merged ? { merged: done.merged } : {}), ...(done.pull ? { pull: done.pull } : {}), ...(done.request ? { request: done.request } : {}) } : null;
}
