// Whether a thinking block starts open: the last one the user opened or closed
// decides for the blocks drawn from then on (those on screen stay as they are).
// Kept in ui-state.json (`thinkingOpen`), or in localStorage in the VSCode
// sidebar, which has no web server.

const LS_KEY = 'caretaker.thinkingOpen';

let open = true;
let onServer = false;

export const thinkingOpenByDefault = (): boolean => open;

/** `saved`: the `thinkingOpen` of ui-state.json. Anything but a boolean leaves blocks open. */
export function loadThinkingFromServer(saved: unknown): void {
  onServer = true;
  if (typeof saved === 'boolean') open = saved;
}

export function loadThinkingFromBrowser(): void {
  onServer = false;
  try {
    open = localStorage.getItem(LS_KEY) !== '0';
  } catch {
    /* storage unavailable: blocks start open */
  }
}

export function rememberThinking(next: boolean): void {
  if (next === open) return;
  open = next;
  if (onServer) {
    void fetch('/api/ui-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thinkingOpen: next }),
    }).catch(() => {});
    return;
  }
  try {
    localStorage.setItem(LS_KEY, next ? '1' : '0');
  } catch {
    /* kept until the view closes */
  }
}
