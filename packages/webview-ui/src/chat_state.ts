// Chat state shared by the main chat (App) and the task cycle viewer. One
// reducer, so a cycle replayed from disk and a cycle streamed live fold into
// the same ChatItem[] the chat renders. Pure TypeScript: no React imports.

import type { SupervisedCall, WakeEvent } from 'caretaker-types';
import type { ChatMessage, CompactionEvent, CompactionInfo, ContextUsage, SupervisorDoubt, ToolAttachmentRecord, ToolDraft } from './bridge.js';
import { writesCanvas } from './canvas_state.js';
import i18n from './i18n/index.js';
import { wakeLine } from './wake_state.js';

export interface UserItem {
  kind: 'user';
  text: string;
  attachments?: ToolAttachmentRecord[];
  /** ISO time: the stored record's, or the browser's for a live item. */
  createdAt?: string;
}
export interface AssistantItem {
  kind: 'assistant';
  text: string;
  /** false once a tool call closes this span or `done` arrives */
  streaming: boolean;
  /** Optional role label shown instead of "assistant" (e.g. the task agent name · model). */
  label?: string;
  /** The model that wrote it, when known. */
  model?: string;
  createdAt?: string;
}
export interface ToolItem {
  kind: 'tool';
  id: string;
  name: string;
  args: unknown;
  result: string | null;
  /** What the supervisor approved: this call, or those of the sub-agent it ran. */
  supervised?: SupervisedCall[];
  createdAt?: string;
}
export interface ThinkingItem {
  kind: 'thinking';
  text: string;
  createdAt?: string;
}
export interface NoticeItem {
  kind: 'notice';
  text: string;
  variant: 'system' | 'block';
  createdAt?: string;
}
/** Where the conversation was compacted. */
export interface CompactionItem {
  kind: 'compaction';
  /** Absent while it is being done. */
  info?: CompactionInfo;
  note: string;
  createdAt?: string;
}
/** A task cycle, shown as a card in the task timeline. Opening it loads the
 *  cycle's chat session (see TaskCycleView). */
export interface CycleItem {
  kind: 'cycle';
  sessionId: string;
  agentId: string;
  role: 'developer' | 'planner' | 'reviewer';
  outcome: string;
  label?: string;
  createdAt: string;
}
export type ChatItem = UserItem | AssistantItem | ToolItem | ThinkingItem | NoticeItem | CompactionItem | CycleItem;

export interface PendingConfirm {
  id: string;
  toolName: string;
  args: unknown;
  /** The supervisor is on and left this one to the user. */
  supervisor?: SupervisorDoubt;
}

/** A message typed while the agent works, not sent yet. */
export interface QueuedMessage {
  id: string;
  text: string;
  attachments?: Array<{ name: string; mime: string; base64: string }>;
}

type Status = 'idle' | 'streaming' | 'error';

export interface State {
  items: ChatItem[];
  /** The one that writes the live text. */
  model?: string;
  status: Status;
  errorText: string | null;
  pendingConfirms: PendingConfirm[];
  /** The tool of the call the supervisor is judging. */
  supervising: string | null;
  /** See the message of the same name. */
  preparing: string | null;
  /** Calls the model is writing, or has written and not begun. */
  drafts: ToolDraft[];
  /** The tool of the call being written now. */
  writing: string | null;
  contextUsage: ContextUsage | null;
  queue: QueuedMessage[];
  /** Queued messages that were not sent, on their way back to the message box. */
  returned: QueuedMessage[];
}

export type Action =
  | { kind: 'queue-add'; message: QueuedMessage }
  | { kind: 'queue-sent'; ids: string[] }
  | { kind: 'queue-removed'; id: string }
  | { kind: 'queue-returned'; ids: string[] }
  | { kind: 'returned-taken' }
  | { kind: 'send-user'; text: string; attachments?: ToolAttachmentRecord[] }
  | { kind: 'wake'; events: WakeEvent[] }
  | { kind: 'model'; model: string }
  | { kind: 'append-chunk'; text: string }
  | { kind: 'append-thinking'; text: string }
  | { kind: 'tool-call'; id: string; name: string; args: unknown }
  | { kind: 'tool-draft'; draft: ToolDraft }
  | { kind: 'tool-result'; id: string; content: string }
  | { kind: 'permission-request'; id: string; toolName: string; args: unknown; supervisor?: SupervisorDoubt }
  | { kind: 'supervising'; tool: string | null }
  | { kind: 'preparing'; command: string | null }
  | { kind: 'supervised'; id: string; approval: SupervisedCall }
  | { kind: 'permission-resolved'; id: string }
  | { kind: 'done' }
  | { kind: 'clear' }
  | { kind: 'error'; text: string }
  | { kind: 'load-history'; messages: ChatMessage[]; streaming?: boolean }
  | { kind: 'context-usage'; usage: ContextUsage | null }
  | { kind: 'compaction'; event: CompactionEvent };

export const localAttachments = (attachments: QueuedMessage['attachments'] = []): ToolAttachmentRecord[] =>
  attachments.map(({ name, mime, base64 }) => ({ mime, id: name, name, base64 }));

function closeStreamingAssistant(items: ChatItem[]): ChatItem[] {
  const last = items[items.length - 1];
  if (!last || last.kind !== 'assistant' || !last.streaming) return items;
  return [...items.slice(0, -1), { ...last, streaming: false }];
}

/** Without the sign that it is being compacted. */
const settled = (items: ChatItem[]): ChatItem[] =>
  items.some((it) => it.kind === 'compaction' && !it.info) ? items.filter((it) => it.kind !== 'compaction' || it.info) : items;

/** Why the agent goes on by itself: a line of caretaker's, never the user's. */
const wakeItems = (events: WakeEvent[], createdAt?: string): ChatItem[] =>
  events.map((event) => ({ kind: 'notice', text: wakeLine(event), variant: 'system', createdAt }));

const compactionNotice = (event: Extract<CompactionEvent, { state: 'failed' | 'nothing' }>): string =>
  event.state === 'nothing'
    ? i18n.t('compaction.nothing')
    : `${i18n.t('compaction.failed', { error: event.error })}${event.stopped ? ` ${i18n.t('compaction.stopped')}` : ''}`;

function reconstructChatItems(messages: ChatMessage[]): ChatItem[] {
  let items: ChatItem[] = [];

  for (const msg of messages) {
    if (msg.recap) {
      // Closing handoff of a task cycle: a labeled markdown bubble — handoffs are
      // long and structured, which the centered plain-text notice mangles.
      items = closeStreamingAssistant(items);
      items.push({ kind: 'assistant', text: msg.content, streaming: false, label: i18n.t('chat.cycleRecap'), createdAt: msg.createdAt });
    } else if (msg.wake) {
      items = [...closeStreamingAssistant(items), ...wakeItems(msg.wake, msg.createdAt)];
    } else if (msg.compaction) {
      items = [...closeStreamingAssistant(items), { kind: 'compaction', info: msg.compaction, note: msg.content, createdAt: msg.createdAt }];
    } else if (msg.role === 'user') {
      items = closeStreamingAssistant(items);
      items.push({ kind: 'user', text: msg.content, attachments: msg.attachments, createdAt: msg.createdAt });
    } else if (msg.role === 'assistant') {
      items = closeStreamingAssistant(items);
      
      if (msg.parts && msg.parts.length > 0) {
        for (const part of msg.parts) {
          if (part.type === 'text') {
            items.push({ kind: 'assistant', text: part.text, streaming: false, model: msg.model, createdAt: msg.createdAt });
          } else if (part.type === 'thinking' && part.text.trim().length > 0) {
            items.push({ kind: 'thinking', text: part.text, createdAt: msg.createdAt });
          } else if (part.type === 'tool_use') {
            // Sessions saved by older ACP runs hold the result before the call.
            const orphan = items.findIndex(
              (it) => it.kind === 'tool' && it.id === part.id && it.name === 'unknown_tool',
            );
            if (orphan !== -1) {
              items[orphan] = { ...(items[orphan] as ToolItem), name: part.name, args: part.args };
              continue;
            }
            items.push({
              kind: 'tool',
              id: part.id,
              name: part.name,
              args: part.args,
              result: null,
              createdAt: msg.createdAt,
            });
          }
        }
      } else {
        items.push({ kind: 'assistant', text: msg.content, streaming: false, model: msg.model, createdAt: msg.createdAt });
      }
    } else if (msg.role === 'tool') {
      const toolCallId = msg.toolCallId;
      if (toolCallId) {
        const idx = items.findIndex(
          (it) => it.kind === 'tool' && it.id === toolCallId && it.result === null,
        );
        if (idx !== -1) {
          const toolItem = items[idx] as ToolItem;
          items[idx] = { ...toolItem, result: msg.content, ...(msg.supervised ? { supervised: msg.supervised } : {}) };
        } else {
          items.push({
            kind: 'tool',
            id: toolCallId,
            name: 'unknown_tool',
            args: {},
            result: msg.content,
            createdAt: msg.createdAt,
          });
        }
      }
    }
  }

  return closeStreamingAssistant(items);
}

/** `at`: when it happened, for what is replayed; absent for now. */
export function chatReducer(state: State, action: Action & { at?: string }): State {
  // ponytail: live items read the clock inside the reducer (StrictMode's double
  // invoke may differ by a millisecond). A reload replaces them with the stored time.
  const now = () => action.at ?? new Date().toISOString();
  switch (action.kind) {
    case 'send-user':
      return {
        ...state,
        status: 'streaming',
        errorText: null,
        items: [...state.items, { kind: 'user', text: action.text, attachments: action.attachments, createdAt: now() }],
      };

    case 'wake':
      return { ...state, status: 'streaming', errorText: null, items: [...closeStreamingAssistant(state.items), ...wakeItems(action.events, now())] };

    case 'compaction': {
      const { event } = action;
      const items = settled(closeStreamingAssistant(state.items));
      const line: ChatItem =
        event.state === 'started'
          ? { kind: 'compaction', note: '', createdAt: now() }
          : event.state === 'done'
            ? { kind: 'compaction', info: event.info, note: event.note, createdAt: now() }
            : { kind: 'notice', text: compactionNotice(event), variant: 'system', createdAt: now() };
      return { ...state, status: 'streaming', errorText: null, items: [...items, line] };
    }

    case 'queue-add':
      if (state.queue.some((m) => m.id === action.message.id)) return state;
      return { ...state, queue: [...state.queue, action.message] };

    case 'queue-sent': {
      const sent = state.queue.filter((m) => action.ids.includes(m.id));
      if (sent.length === 0) return state;
      const attachments = sent.flatMap((m) => localAttachments(m.attachments));
      return {
        ...state,
        // The turn it was queued behind may be over by the time it is sent.
        status: 'streaming',
        errorText: null,
        queue: state.queue.filter((m) => !action.ids.includes(m.id)),
        items: [
          ...closeStreamingAssistant(state.items),
          { kind: 'user', text: sent.map((m) => m.text).filter(Boolean).join('\n\n'), attachments, createdAt: now() },
        ],
      };
    }

    case 'queue-removed':
      return { ...state, queue: state.queue.filter((m) => m.id !== action.id) };

    case 'queue-returned': {
      const back = state.queue.filter((m) => action.ids.includes(m.id));
      if (back.length === 0) return state;
      return {
        ...state,
        queue: state.queue.filter((m) => !action.ids.includes(m.id)),
        returned: [...state.returned, ...back],
      };
    }

    case 'returned-taken':
      return { ...state, returned: [] };

    case 'model':
      return { ...state, model: action.model };

    case 'append-chunk': {
      const last = state.items[state.items.length - 1];
      if (last && last.kind === 'assistant' && last.streaming) {
        const updated: AssistantItem = { ...last, text: last.text + action.text };
        return { ...state, items: [...state.items.slice(0, -1), updated] };
      }
      return {
        ...state,
        items: [...state.items, { kind: 'assistant', text: action.text, streaming: true, model: state.model, createdAt: now() }],
      };
    }

    case 'append-thinking': {
      const last = state.items[state.items.length - 1];
      if (last && last.kind === 'thinking') {
        const updated: ThinkingItem = { ...last, text: last.text + action.text };
        return { ...state, items: [...state.items.slice(0, -1), updated] };
      }
      return {
        ...state,
        items: [...state.items, { kind: 'thinking', text: action.text, createdAt: now() }],
      };
    }

    case 'tool-draft': {
      const { index, name, chars, start, end } = action.draft;
      const drafts = state.drafts.filter((d) => d.index !== index);
      return { ...state, writing: name, drafts: [...drafts, { index, name, chars, start, end }].sort((a, b) => a.index - b.index) };
    }

    case 'tool-call': {
      // Calls begin in the order they were written.
      state = { ...state, drafts: state.drafts.slice(1), writing: null };
      // A repeated id refines the call's args (ACP sends the input late).
      const known = state.items.findIndex((it) => it.kind === 'tool' && it.id === action.id);
      if (known >= 0) {
        const items = [...state.items];
        items[known] = { ...(items[known] as ToolItem), name: action.name, args: action.args };
        return { ...state, items };
      }
      return {
        ...state,
        items: [
          ...closeStreamingAssistant(state.items),
          { kind: 'tool', id: action.id, name: action.name, args: action.args, result: null, createdAt: now() },
        ],
      };
    }

    case 'tool-result': {
      const idx = state.items.findIndex(
        (it) => it.kind === 'tool' && it.id === action.id && it.result === null,
      );
      if (idx < 0) return state;
      const tool = state.items[idx] as ToolItem;
      const updated: ToolItem = { ...tool, result: action.content };
      return {
        ...state,
        items: [...state.items.slice(0, idx), updated, ...state.items.slice(idx + 1)],
      };
    }

    case 'supervising':
      return { ...state, supervising: action.tool };

    case 'preparing':
      return { ...state, preparing: action.command };

    case 'supervised': {
      // The last with this id: some providers number their calls anew each turn.
      const idx = state.items.map((it) => it.kind === 'tool' && it.id === action.id).lastIndexOf(true);
      if (idx < 0) return state;
      const items = [...state.items];
      const tool = items[idx] as ToolItem;
      items[idx] = { ...tool, supervised: [...(tool.supervised ?? []), action.approval] };
      return { ...state, items };
    }

    case 'permission-request':
      return {
        ...state,
        pendingConfirms: [
          ...state.pendingConfirms,
          { id: action.id, toolName: action.toolName, args: action.args, supervisor: action.supervisor },
        ],
      };

    case 'permission-resolved':
      return {
        ...state,
        pendingConfirms: state.pendingConfirms.filter((p) => p.id !== action.id),
      };

    case 'done':
      return {
        ...state,
        status: 'idle',
        pendingConfirms: [],
        supervising: null,
        preparing: null,
        drafts: [],
        writing: null,
        items: settled(closeStreamingAssistant(state.items)),
      };

    case 'clear':
      return {
        ...state,
        items: [],
        model: undefined,
        status: 'idle',
        errorText: null,
        pendingConfirms: [],
        supervising: null,
        preparing: null,
        drafts: [],
        writing: null,
        contextUsage: null,
        queue: [],
        returned: [],
      };

    case 'error':
      return {
        ...state,
        status: 'error',
        errorText: action.text,
        pendingConfirms: [],
        supervising: null,
        preparing: null,
        drafts: [],
        writing: null,
        items: settled(closeStreamingAssistant(state.items)),
      };

    case 'load-history': {
      const historyItems = reconstructChatItems(action.messages);
      return {
        ...state,
        items: historyItems,
        model: undefined,
        // A cycle opened mid-run keeps the stream indicator on until its `done`.
        status: action.streaming ? 'streaming' : 'idle',
        errorText: null,
        pendingConfirms: [],
        supervising: null,
        preparing: null,
        drafts: [],
        writing: null,
      };
    }

    case 'context-usage':
      return {
        ...state,
        contextUsage: action.usage,
      };
  }
}

/** What keeps the chat still, for the line at its end. */
export const activityOf = (s: State): 'canvas' | 'tool' | 'supervisor' | undefined =>
  s.writing ? (writesCanvas(s.writing) ? 'canvas' : 'tool') : s.supervising ? 'supervisor' : undefined;

export const initialChatState: State = {
  items: [],
  status: 'idle',
  errorText: null,
  pendingConfirms: [],
  supervising: null,
  preparing: null,
  drafts: [],
  writing: null,
  contextUsage: null,
  queue: [],
  returned: [],
};
