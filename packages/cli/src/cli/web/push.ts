// Notifications that reach a device with the GUI closed (Web Push): a phone
// where it is installed, above all. They go, encrypted for that device, through
// the push service of its browser's maker; there is no server of ours. The page's
// side is webview-ui `push.ts` and `pwa/sw.js`.

import { createHash } from 'node:crypto';
import type { Hono } from 'hono';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { ChatMark, OpenTask } from 'webview-ui/bridge';
import { decrypt, encrypt } from '../../lib/encryption.js';
import { loadAgents, loadConfig, loadPushState, savePushState, type PushState, type PushSubscriber } from '../../store/json.js';
import { listChats } from './chat_list.js';
import { chatMarks, chatSeen, onChatsChange } from './live_chat.js';
import { onOpenTasks } from './open_tasks.js';
import { pushTexts, type PushTexts } from './push_texts.js';

/** Read by `pwa/sw.js`. */
export interface PushMessage {
  title: string;
  body: string;
  /** The conversation, or `task:<id>`: as in the page's notices. */
  id: string;
  /** Of a task. */
  projectId?: string;
}

/** Apple refuses a sender that gives no address of its own. */
const SUBJECT = 'https://github.com/Hyperwindmill/caretaker-cli';
/** For a device that is off: later than this it is no news. */
const TTL_SECONDS = 24 * 3600;
const MAX_SUBSCRIBERS = 50;
/** What is seen or answered at once is not worth a notification. */
export const SETTLE_MS = 3000;

let saving: Promise<unknown> = Promise.resolve();

/** One change at a time. The key pair is made the first time. */
function change(edit: (state: PushState) => PushSubscriber[]): Promise<PushState> {
  const done = saving.then(async () => {
    let state = await loadPushState();
    const isNew = !state?.publicKey;
    if (!state || isNew) {
      const keys = generateVAPIDKeys();
      state = { publicKey: keys.publicKey, privateKey: encrypt(keys.privateKey), subscribers: [] };
    }
    const subscribers = edit(state);
    if (!isNew && subscribers === state.subscribers) return state;
    const next = { ...state, subscribers };
    await savePushState(next);
    return next;
  });
  saving = done.catch(() => {});
  return done;
}

export function parseSubscriber(value: any): PushSubscriber | null {
  const { endpoint, keys, language } = value ?? {};
  const key = (v: unknown) => typeof v === 'string' && /^[\w-]{1,200}=*$/.test(v);
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || !key(keys?.p256dh) || !key(keys?.auth)) return null;
  if (!URL.canParse(endpoint) || new URL(endpoint).protocol !== 'https:') return null;
  return {
    endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    ...(typeof language === 'string' && /^[a-z]{2,3}$/.test(language) ? { language } : {}),
  };
}

export const subscribe = (one: PushSubscriber) =>
  change(({ subscribers }) => [...subscribers.filter((s) => s.endpoint !== one.endpoint), one].slice(-MAX_SUBSCRIBERS));

export const unsubscribe = (endpoint: string) =>
  change(({ subscribers }) => {
    const rest = subscribers.filter((s) => s.endpoint !== endpoint);
    return rest.length === subscribers.length ? subscribers : rest;
  });

type Send = typeof sendNotification;

/** Why it was not taken; null when it was. */
async function sendTo(one: PushSubscriber, message: PushMessage, state: PushState, send: Send): Promise<string | null> {
  try {
    await send({ endpoint: one.endpoint, keys: one.keys }, JSON.stringify(message), {
      vapidDetails: { subject: SUBJECT, publicKey: state.publicKey, privateKey: decrypt(state.privateKey) },
      TTL: TTL_SECONDS,
      urgency: 'high',
      // A device that was off gets only the last of each conversation.
      topic: createHash('sha256').update(message.id).digest('base64url').slice(0, 32),
      timeout: 15_000,
    });
    return null;
  } catch (err) {
    const { statusCode, body } = err as { statusCode?: number; body?: string };
    // The device took its permission back, or the app is no longer installed.
    if (statusCode === 404 || statusCode === 410) await unsubscribe(one.endpoint);
    return statusCode ? `HTTP ${statusCode} ${(body ?? '').slice(0, 300)}`.trim() : err instanceof Error ? err.message : String(err);
  }
}

/** To every device, in its language. */
export async function pushToAll(make: (texts: PushTexts) => PushMessage, send: Send = sendNotification): Promise<void> {
  const [state, { language }] = await Promise.all([loadPushState(), loadConfig()]);
  await Promise.all(
    (state?.subscribers ?? []).map(async (one) => {
      const failure = await sendTo(one, make(pushTexts(language ?? one.language)), state!, send);
      if (failure) console.warn(`[web] notification not sent through ${new URL(one.endpoint).host}: ${failure}`);
    }),
  );
}

export function registerPush(app: Hono): void {
  app.get('/api/push', async (c) => c.json({ publicKey: (await change((s) => s.subscribers)).publicKey }));
  app.post('/api/push/subscribe', async (c) => {
    const one = parseSubscriber(await c.req.json().catch(() => null));
    if (!one) return c.json({ ok: false, error: 'Not a push subscription.' }, 400);
    await subscribe(one);
    return c.json({ ok: true });
  });
  app.post('/api/push/unsubscribe', async (c) => {
    const { endpoint } = (await c.req.json().catch(() => null)) ?? {};
    await unsubscribe(String(endpoint));
    return c.json({ ok: true });
  });
  app.post('/api/push/test', async (c) => {
    const { endpoint } = (await c.req.json().catch(() => null)) ?? {};
    const state = await loadPushState();
    const one = state?.subscribers.find((s) => s.endpoint === endpoint);
    if (!one) return c.json({ ok: false, error: 'This device is not subscribed.' }, 404);
    const { language } = await loadConfig();
    const error = await sendTo(one, { title: 'Caretaker', body: pushTexts(language ?? one.language).test, id: 'test' }, state!, sendNotification);
    return c.json(error ? { ok: false, error } : { ok: true });
  });
}

type Marks = Record<string, ChatMark>;
const taskKey = (id: string) => `task:${id}`;

/** The same rule as the page's own notices (webview-ui `chat_notices.ts`): what
 *  wants the user only now. What was marked before the start is no news. */
export class PushNotices {
  private marks: Marks | null = null;
  private tasks: OpenTask[] | null = null;
  private readonly settling = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly chats: () => Marks,
    private readonly seen: (sessionId: string) => boolean,
    private readonly notify: (id: string, mark: ChatMark, task?: OpenTask) => void,
  ) {}

  tasksChanged(tasks: OpenTask[]): void {
    this.tasks = tasks;
    this.changed();
  }

  changed(): void {
    if (!this.tasks) return;
    const before = this.marks;
    // Of a task started by a conversation, the conversation tells.
    const ofTasks = this.tasks.flatMap((t) => (t.mark && !t.fromChat ? [[taskKey(t.id), t.mark] as const] : []));
    const now: Marks = { ...this.chats(), ...Object.fromEntries(ofTasks) };
    this.marks = now;
    for (const [id, timer] of this.settling) {
      if (before?.[id] === now[id]) continue;
      clearTimeout(timer);
      this.settling.delete(id);
    }
    if (!before) return;
    for (const [id, mark] of Object.entries(now)) {
      if (mark === 'working' || before[id] === mark) continue;
      const timer = setTimeout(() => {
        this.settling.delete(id);
        if (!this.seen(id)) this.notify(id, mark, this.tasks?.find((t) => taskKey(t.id) === id));
      }, SETTLE_MS);
      timer.unref();
      this.settling.set(id, timer);
    }
  }

  stop(): void {
    for (const timer of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
  }
}

async function tell(id: string, mark: ChatMark, task?: OpenTask): Promise<void> {
  const config = await loadConfig();
  if (!config.notifications || !(await loadPushState())?.subscribers.length) return;
  if (task) {
    return pushToAll((texts) => {
      const what = mark === 'confirm' ? texts.taskBlocked : texts.taskDone;
      return { id, projectId: task.projectId, title: task.title, body: task.reason ? `${what}: ${task.reason}` : what };
    });
  }
  const { sessions } = await listChats(await loadAgents(), config.projects ?? []);
  const title = sessions.find((s) => s.id === id)?.title.slice(0, 200) ?? 'Caretaker';
  return pushToAll((texts) => ({ id, title, body: texts[mark as 'confirm' | 'unread' | 'failed'] }));
}

let stop: (() => void) | null = null;

export function startPushNotices(): void {
  stopPushNotices();
  const notices = new PushNotices(chatMarks, chatSeen, (id, mark, task) => {
    tell(id, mark, task).catch((err) => console.warn('[web] notification not sent:', err));
  });
  const stopChats = onChatsChange(() => notices.changed());
  const stopTasks = onOpenTasks((tasks) => notices.tasksChanged(tasks));
  stop = () => {
    stopChats();
    stopTasks();
    notices.stop();
  };
}

export function stopPushNotices(): void {
  stop?.();
  stop = null;
}
