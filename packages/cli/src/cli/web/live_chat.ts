// The conversations at work, or open in some window. The run belongs to the
// server and windows only follow it: leaving a conversation, closing the page or
// losing the network stops nothing, and whoever opens it again gets what
// happened so far, then the rest live. One run per conversation, whichever
// window writes.

import { randomUUID } from 'node:crypto';
import type { AgentConfig, ProviderConfig, WakeEvent } from '../../types.js';
import type { ChatMark, ChatMessage, ConfirmDecision, EditorAt, HostToView, LiveEvent, PageInstructions, QueuedInput } from 'webview-ui/bridge';
import type { ChatCallbacks, WebSessionController } from './server.js';
import { setUnread, unreadChats } from './unread_chats.js';

/** One window's way in. The same function joins and leaves. */
export type Watcher = (msg: HostToView) => void;

export interface ChatStart extends Omit<QueuedInput, 'id'> {
  queueId?: string;
  voice?: boolean;
  plugins?: { choices?: Record<string, string>; instructions?: PageInstructions[] };
  /** The level of a new conversation. */
  reasoning?: string;
  /** Whether a new conversation coordinates tasks. */
  coordinator?: boolean;
  /** Whether a new conversation works in a git worktree of its own. */
  worktree?: boolean;
  editor?: EditorAt;
}

type Controller = Pick<WebSessionController, 'start' | 'wake' | 'compact' | 'abort' | 'unqueue' | 'holdQueue' | 'getContextUsage'>;

interface Run {
  /** The conversation as it was before the run; null when it failed before reading it. */
  before: Promise<ChatMessage[] | null>;
  setBefore: (messages: ChatMessage[] | null) => void;
  log: LiveEvent[];
  /** By the user, who needs no telling. */
  stopped?: boolean;
  ended: Promise<void>;
  setEnded: () => void;
}

const chats = new Map<string, LiveChat>();
const changeListeners = new Set<(list: boolean) => void>();

/** The marks may have changed; with `list`, some conversation was created or has
 *  finished a run. */
export function onChatsChange(listener: (list: boolean) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}
export const chatsChanged = (list = false) => changeListeners.forEach((listener) => listener(list));

export function chatMarks(): Record<string, ChatMark> {
  const marks: Record<string, ChatMark> = { ...unreadChats() };
  for (const [id, chat] of chats) if (chat.running) marks[id] = chat.waiting ? 'confirm' : 'working';
  return marks;
}

/** The one of a saved conversation. Join it, or nothing keeps it. */
export function liveChat(sessionId: string): LiveChat {
  let chat = chats.get(sessionId);
  if (!chat) chats.set(sessionId, (chat = new LiveChat(sessionId)));
  return chat;
}

/** Whether it is at work, without making one to ask. */
export const chatRunning = (sessionId: string): boolean => chats.get(sessionId)?.running ?? false;

/** Whether the user has it before them in some window. */
export const chatSeen = (sessionId: string): boolean => chats.get(sessionId)?.seen ?? false;

/** At work, or open in some window. */
export const chatInUse = (sessionId: string): boolean => chats.has(sessionId);

/** Before a conversation is deleted: its run must not write it again. */
export async function endChat(sessionId: string): Promise<void> {
  const chat = chats.get(sessionId);
  if (chat) {
    await chat.stop();
    chats.delete(sessionId);
  }
  if (setUnread(sessionId, null)) chatsChanged();
}

export function stopAllChats(): void {
  for (const chat of chats.values()) chat.abort();
}

export class LiveChat {
  private controller: Controller | null = null;
  private builtFor: { agent: AgentConfig; provider: ProviderConfig } | null = null;
  private run: Run | null = null;
  /** Runs begun so far. */
  private runs = 0;
  /** Those that have joined, and among them those that have what came before. */
  private readonly watchers = new Set<Watcher>();
  private readonly following = new Set<Watcher>();
  /** Those with the user before them. */
  private readonly seeing = new Set<Watcher>();
  private readonly confirms = new Map<string, (d: ConfirmDecision) => void>();
  private readonly queued = new Map<string, { message: QueuedInput; from: Watcher }>();
  /** What ended with no window open and is in no saved message: told to the next one. */
  private missed: HostToView[] = [];

  /** Without an id, a conversation that has no message yet. */
  constructor(private id: string | null = null) {}

  get running(): boolean {
    return this.run !== null;
  }

  /** For the user's answer. */
  get waiting(): boolean {
    return this.confirms.size > 0;
  }

  get seen(): boolean {
    return this.seeing.size > 0;
  }

  /** What the controller was built with; null before the first message. */
  get runtime(): { agent: AgentConfig; provider: ProviderConfig } | null {
    return this.builtFor;
  }

  /** Never while a run is on. */
  use(controller: Controller, agent: AgentConfig, provider: ProviderConfig): void {
    this.controller = controller;
    this.builtFor = { agent, provider };
  }

  async contextUsage(): ReturnType<Controller['getContextUsage']> {
    return this.controller?.getContextUsage() ?? null;
  }

  /** A new conversation has nothing to `open`. */
  join(watcher: Watcher): void {
    this.watchers.add(watcher);
    if (!this.id) this.following.add(watcher);
  }

  leave(watcher: Watcher): void {
    this.watchers.delete(watcher);
    this.following.delete(watcher);
    this.seeing.delete(watcher);
    this.release();
  }

  /** Whether the user is looking at it in this window: then it is read. */
  look(watcher: Watcher, on: boolean): void {
    if (on) this.seeing.add(watcher);
    else this.seeing.delete(watcher);
    if (on && this.id && setUnread(this.id, null)) chatsChanged();
  }

  /** Send a joined window the conversation, then whatever happens in it.
   *  `read` gives the saved messages. */
  async open(watcher: Watcher, read: () => Promise<ChatMessage[]>): Promise<void> {
    for (;;) {
      const { run, runs } = this;
      const saved = await read();
      const messages = run ? await run.before : saved;
      if (!this.watchers.has(watcher)) return;
      // A run began or ended meanwhile: what was read may lack a part.
      if (this.run !== run || this.runs !== runs || !messages) continue;
      watcher({ type: 'sessionLoaded', messages, ...(run ? { live: [...run.log] } : {}) });
      for (const msg of this.missed.splice(0)) watcher(msg);
      this.following.add(watcher);
      return;
    }
  }

  /** Send a message. While a run is on it waits in its queue. */
  async start(input: ChatStart, from: Watcher): Promise<void> {
    const controller = this.controller!;
    // Two windows may both have found it idle: the second one's message waits.
    const queueId = input.queueId ?? (this.run ? randomUUID() : undefined);
    const begins = !this.run;
    if (begins) this.begin();
    const { prompt: text, attachments } = input;
    if (queueId) {
      const message = { id: queueId, prompt: text, attachments };
      this.queued.set(queueId, { message, from });
      this.emit({ type: 'queued', message }, from);
    } else {
      this.emit({ type: 'userMessage', prompt: text, attachments }, from);
    }
    await controller.start(text, this.callbacks(), attachments, input.voice, input.plugins, queueId, input.reasoning, input.coordinator, input.worktree, input.editor);
  }

  /** A turn that no message of the user begins. Never while a run is on. */
  async wake(events: WakeEvent[]): Promise<void> {
    this.begin();
    this.emit({ type: 'wake', events });
    await this.controller!.wake(events, this.callbacks());
  }

  /** Never while a run is on: what is written meanwhile waits for its end. */
  async compact(focus?: string): Promise<void> {
    this.begin();
    await this.controller!.compact(focus, this.callbacks());
  }

  /** See the controller. */
  holdQueue(): void {
    this.controller?.holdQueue();
  }

  unqueue(id: string): void {
    if (!this.controller?.unqueue(id)) return;
    this.queued.delete(id);
    this.emit({ type: 'queueRemoved', id });
  }

  answer(id: string, decision: ConfirmDecision): void {
    const resolve = this.confirms.get(id);
    if (!resolve) return;
    this.confirms.delete(id);
    chatsChanged();
    this.emit({ type: 'permission_resolved', id });
    resolve(decision);
  }

  abort(): void {
    if (this.run) this.run.stopped = true;
    const returned = this.controller?.abort() ?? [];
    this.rejectConfirms();
    this.giveBack(returned);
  }

  /** Abort, and wait for the run to have written its last. */
  async stop(): Promise<void> {
    const ended = this.run?.ended;
    this.abort();
    if (!ended) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([ended, new Promise((resolve) => (timer = setTimeout(resolve, 5000)))]);
    clearTimeout(timer);
  }

  private begin(): void {
    let setBefore!: Run['setBefore'];
    let setEnded!: () => void;
    const before = new Promise<ChatMessage[] | null>((resolve) => (setBefore = resolve));
    const ended = new Promise<void>((resolve) => (setEnded = resolve));
    this.run = { before, setBefore, log: [], ended, setEnded };
    this.runs++;
    // An error nobody has seen is of the run before.
    this.missed = this.missed.filter((msg) => msg.type !== 'error');
    if (this.id) setUnread(this.id, null);
    chatsChanged();
  }

  /** Called by the controller in the same step in which it becomes free. */
  private end(last: HostToView): void {
    const run = this.run;
    this.rejectConfirms();
    this.run = null;
    if (last.type === 'error' && this.following.size === 0) this.missed.push(last);
    this.emit(last);
    run?.setBefore(null);
    run?.setEnded();
    if (this.id && this.seeing.size === 0 && !run?.stopped) setUnread(this.id, last.type === 'error' ? 'failed' : 'unread');
    chatsChanged(true);
    // After the controller has given back what it did not send.
    queueMicrotask(() => this.release());
  }

  private callbacks(): ChatCallbacks {
    return {
      onHistory: (messages) => this.run?.setBefore(messages),
      onModel: (model) => this.emit({ type: 'model', model }),
      onChunk: (text) => this.emit({ type: 'chunk', text }),
      onThinking: (text) => this.emit({ type: 'thinking', text }),
      onToolDraft: (draft) => this.emit({ type: 'tool_draft', ...draft }),
      onToolCall: (id, name, args) => this.emit({ type: 'tool_call', id, name, args }),
      onToolResult: (id, content) => this.emit({ type: 'tool_result', id, content }),
      onSupervising: (tool) => this.emit({ type: 'supervising', tool }),
      onSupervised: (id, approval) => this.emit({ type: 'supervised', id, approval }),
      askConfirm: (id, toolName, args, supervisor) =>
        new Promise((resolve) => {
          this.confirms.set(id, resolve);
          chatsChanged();
          this.emit({ type: 'permission_request', id, toolName, args, supervisor });
        }),
      onError: (message, by) => this.end({ type: 'error', message, ...by }),
      onDone: () => {
        this.end({ type: 'done' });
        void this.contextUsage().then((usage) => this.emit({ type: 'contextUsage', usage }));
      },
      onPreparing: (command) => this.emit({ type: 'preparing', command }),
      onContext: (usage) => this.emit({ type: 'contextUsage', usage }),
      onCompaction: (event) => this.emit({ type: 'compaction', event }),
      onQueueSent: (ids) => {
        for (const id of ids) this.queued.delete(id);
        this.emit({ type: 'queueSent', ids });
      },
      onQueueReturned: (ids) => this.giveBack(ids),
      onSessionCreated: (sessionId) => {
        this.id = sessionId;
        chats.set(sessionId, this);
        this.emit({ type: 'sessionCreated', agentId: this.builtFor!.agent.id, sessionId });
        chatsChanged(true);
      },
    };
  }

  private emit(msg: HostToView, except?: Watcher): void {
    if (this.run) record(this.run.log, msg);
    for (const watcher of this.following) if (watcher !== except) watcher(msg);
  }

  private rejectConfirms(): void {
    for (const id of [...this.confirms.keys()]) this.answer(id, 'reject');
  }

  /** Messages that will not be sent go back to the window that wrote them, or
   *  to another one if it is gone: to one only, or each would send them again. */
  private giveBack(ids: string[]): void {
    const to = new Map<Watcher, string[]>();
    for (const id of ids) {
      const entry = this.queued.get(id);
      if (!entry) continue;
      this.queued.delete(id);
      const watcher = this.following.has(entry.from) ? entry.from : [...this.following][0];
      if (watcher) to.set(watcher, [...(to.get(watcher) ?? []), id]);
      else this.missed.push({ type: 'queued', message: entry.message }, { type: 'queueReturned', ids: [id] });
      this.emit({ type: 'queueRemoved', id }, watcher);
    }
    for (const [watcher, mine] of to) watcher({ type: 'queueReturned', ids: mine });
  }

  private release(): void {
    if (this.id && !this.run && this.watchers.size === 0 && this.missed.length === 0 && chats.get(this.id) === this) {
      chats.delete(this.id);
    }
  }
}

/** Keep `msg` for who opens the conversation later, in as few events as tell the same. */
function record(log: LiveEvent[], msg: HostToView): void {
  const last = log[log.length - 1]?.msg;
  if ((msg.type === 'chunk' || msg.type === 'thinking') && last?.type === msg.type) {
    log[log.length - 1] = { at: log[log.length - 1].at, msg: { type: msg.type, text: last.text + msg.text } };
  } else if (msg.type === 'tool_draft' && last?.type === 'tool_draft' && last.index === msg.index) {
    log[log.length - 1] = { at: log[log.length - 1].at, msg };
  } else if (msg.type === 'contextUsage') {
    // Only the last one still says anything.
    const before = log.findIndex((e) => e.msg.type === 'contextUsage');
    if (before >= 0) log.splice(before, 1);
    log.push({ at: new Date().toISOString(), msg });
  } else {
    log.push({ at: new Date().toISOString(), msg });
  }
}
