// The app's side of the plugin pages: who may speak to it, and what they hear.
// Pure TypeScript, no React.

import type { State } from './chat_state.js';

export type SessionState = 'idle' | 'working' | 'waiting' | 'error';

/** What a page is told, marked so that neither side mistakes other messages for it. */
export interface PageContext {
  caretaker: 1;
  type: 'context';
  /** Absent without the `session:state` permission. */
  session?: { state: SessionState };
}

export function sessionStateOf(chat: Pick<State, 'status' | 'pendingConfirms'>): SessionState {
  if (chat.pendingConfirms.length > 0) return 'waiting';
  if (chat.status === 'streaming') return 'working';
  return chat.status === 'error' ? 'error' : 'idle';
}

export function pageContext(permissions: string[], state: SessionState): PageContext {
  return { caretaker: 1, type: 'context', ...(permissions.includes('session:state') ? { session: { state } } : {}) };
}

const frames = new Map<unknown, (data: unknown) => void>();

/** Hear the messages of one iframe's window; returns the way to stop. */
export function listenToFrame(source: unknown, onMessage: (data: unknown) => void): () => void {
  frames.set(source, onMessage);
  return () => frames.delete(source);
}

/** The server's messages reach the app as `message` events on the window, and
 *  any iframe can post there too. Messages from another window go to the
 *  frame's own listener, or nowhere: never to the app. */
export function gateFrameMessage(
  event: Pick<MessageEvent, 'source' | 'data' | 'stopImmediatePropagation'>,
  self: unknown,
): void {
  if (!event.source || event.source === self) return;
  event.stopImmediatePropagation();
  frames.get(event.source)?.(event.data);
}

/** Must run before any other `message` listener is added. */
export function installFrameGate(): void {
  window.addEventListener('message', (e) => gateFrameMessage(e, window), true);
}
