// The conversation this window has open, for when its page starts again: a
// reload, a lost connection, a tab the browser had put to sleep.

const KEY = 'caretaker.openChat';

export function lastOpenChat(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberOpenChat(sessionId: string | null): void {
  try {
    if (sessionId) sessionStorage.setItem(KEY, sessionId);
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage turned off: the window starts on a new conversation.
  }
}
