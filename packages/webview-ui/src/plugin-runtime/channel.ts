// The page's side of the conversation with caretaker. Runs inside a plugin's
// iframe; the other side is plugin_frames.ts.

import type { PageContext } from '../plugin_frames.js';

let context: PageContext = { caretaker: 1, type: 'context' };
const listeners = new Set<() => void>();

window.addEventListener('message', (e) => {
  const msg = e.data as PageContext | null;
  if (e.source !== window.parent || msg?.caretaker !== 1 || msg.type !== 'context') return;
  context = msg;
  for (const listener of [...listeners]) listener();
});

/** Given to a page without React as the second argument of `mount`. */
export const caretaker = {
  getContext: () => context,
  /** Calls back at every change; returns the way to stop. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function announceReady(): void {
  window.parent.postMessage({ caretaker: 1, type: 'ready' }, '*');
}

export async function loadEntry(): Promise<Record<string, unknown>> {
  const url = document.querySelector<HTMLMetaElement>('meta[name="caretaker-entry"]')!.content;
  return import(url);
}
