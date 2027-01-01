// The page's side of the conversation with caretaker. Runs inside a plugin's
// iframe; the other side is plugin_frames.ts.

import type { PageContext, PageReply, PageToolCall, SelectOption } from '../plugin_frames.js';

let told: PageContext = { caretaker: 1, type: 'context', choices: {}, files: 0, language: 'en', theme: 'dark', panel: false };
let returns = 0;
let context = told;
const listeners = new Set<() => void>();
const toolListeners = new Set<(tool: string, args: any) => void>();
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let lastId = 0;

const post = (msg: Record<string, unknown>) => window.parent.postMessage({ caretaker: 1, ...msg }, '*');

function update(): void {
  context = { ...told, files: told.files + returns };
  for (const listener of [...listeners]) listener();
}

window.addEventListener('message', (e) => {
  const msg = e.data as PageContext | PageToolCall | PageReply | null;
  if (e.source !== window.parent || msg?.caretaker !== 1) return;
  if (msg.type === 'context') {
    told = msg;
    document.documentElement.dataset.theme = msg.theme;
    update();
  } else if (msg.type === 'tool') {
    for (const listener of [...toolListeners]) listener(msg.tool, msg.args);
  } else if (msg.type === 'reply') {
    const { resolve, reject } = waiting.get(msg.id) ?? {};
    waiting.delete(msg.id);
    if (msg.error) reject?.(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
    else resolve?.(msg.result);
  }
});

// The user is back on this page, maybe from a program that changed its files.
window.addEventListener('focus', () => {
  returns += 1;
  update();
});

function askFiles<T>(request: Record<string, unknown>): Promise<T> {
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    post({ type: 'files', id, request });
  });
}

type Encoding = { encoding?: 'utf8' | 'base64' };

/** Given to a page without React as the second argument of `mount`. */
export const caretaker = {
  getContext: () => context,
  /** Calls back at every change; returns the way to stop. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** The options of one of the page's menus (`ui.composer`). */
  setOptions: (select: string, options: SelectOption[]) => post({ type: 'options', select, options }),
  /** Text for the agent, sent with each message from now on; `''` for none. */
  setInstructions: (text: string) => post({ type: 'instructions', text }),
  /** Calls back when the agent uses one of the plugin's tools; returns the way to stop. */
  onToolCall(listener: (tool: string, args: any) => void): () => void {
    toolListeners.add(listener);
    return () => toolListeners.delete(listener);
  },
  /** The files the user approved. Paths start with `~/`. A refusal is an Error
   *  with a `code`: `denied`, `changed`, `invalid`, `failed`. */
  files: {
    list: (path: string) => askFiles<{ name: string; kind: 'file' | 'folder' }[]>({ op: 'list', path }),
    /** null when there is no such file. */
    read: (path: string, { encoding }: Encoding = {}) =>
      askFiles<{ content: string; version: string } | null>({ op: 'read', path, encoding }),
    /** `version` is the one `read` gave, or null for a new file. */
    write: (path: string, content: string, { version, encoding }: Encoding & { version: string | null }) =>
      askFiles<{ version: string }>({ op: 'write', path, content, version, encoding }),
    /** A file, with the version `read` gave, or an empty folder. */
    remove: (path: string, { version }: { version?: string } = {}) => askFiles<null>({ op: 'remove', path, version }),
  },
};

export function announceReady(): void {
  post({ type: 'ready' });
}

export async function loadEntry(): Promise<Record<string, unknown>> {
  const url = document.querySelector<HTMLMetaElement>('meta[name="caretaker-entry"]')!.content;
  return import(url);
}
