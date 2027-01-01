// The colours of the web GUI and the desktop app: dark or light, or what the
// system says. styles.css reads the one in use from `data-theme` on <html>,
// which the page sets before its first paint (index.html) and this module keeps
// up to date. In VSCode the editor's theme decides, and nothing here acts.

import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

/** The theme chosen in caretaker.json (`theme`); undefined is automatic. */
export function chosenTheme(value: unknown): Theme | undefined {
  return value === 'light' || value === 'dark' ? value : undefined;
}

const root = typeof document === 'undefined' ? undefined : document.documentElement;

/** False in VSCode, where there is nothing to choose. */
export const canChooseTheme = root?.dataset.surface === 'web';

const system = canChooseTheme ? window.matchMedia('(prefers-color-scheme: light)') : undefined;
const listeners = new Set<() => void>();
let chosen = chosenTheme(root?.dataset.chosenTheme);

const currentTheme = (): Theme => chosen ?? (system?.matches ? 'light' : 'dark');

/** As in index.html. */
const BAR: Record<Theme, string> = { light: '#ffffff', dark: '#121214' };

function apply(): void {
  if (!canChooseTheme || !root || root.dataset.theme === currentTheme()) return;
  // All at once: with their transitions on, parts of the page lag behind.
  root.dataset.switching = '';
  root.dataset.theme = currentTheme();
  // The bar of a phone, over the installed app.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[currentTheme()]);
  void document.body.offsetHeight;
  delete root.dataset.switching;
  for (const listener of [...listeners]) listener();
}
system?.addEventListener('change', apply);

/** Follow the choice of caretaker.json, which can change while the GUI is open. */
export function setTheme(value: unknown): void {
  chosen = chosenTheme(value);
  apply();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The theme in use, for what the stylesheet does not reach: the frames. */
export const useTheme = (): Theme => useSyncExternalStore(subscribe, currentTheme);
