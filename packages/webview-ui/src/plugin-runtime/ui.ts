// `@caretaker/ui`: what a plugin page written with React imports.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { SessionState } from '../plugin_frames.js';
import { caretaker } from './channel.js';

export { caretaker };

const useContext = () => useSyncExternalStore(caretaker.subscribe, caretaker.getContext);

const IDLE = { state: 'idle' as const };

/** The open chat session. Needs the `session:state` permission; without it the
 *  session always looks idle. */
export function useSession(): { state: SessionState } {
  return useContext().session ?? IDLE;
}

/** What is chosen in one of the plugin's menus; undefined until it has options. */
export function useChoice(select: string): string | undefined {
  return useContext().choices[select];
}

/** A number that changes when the files may have changed: read them again in an
 *  effect that depends on it. */
export function useFilesVersion(): number {
  return useContext().files;
}

/** The language of the GUI, such as `en` or `it`. */
export function useLanguage(): string {
  return useContext().language;
}

/** `light` or `dark`. The `--caretaker-*` colours follow it by themselves. */
export function useTheme(): 'light' | 'dark' {
  return useContext().theme;
}

/** Whether the chat's panel, with the plugin's `ui.panel` pages, is on screen:
 *  a backdrop that draws the same thing there can leave it to the panel. */
export function usePanelOpen(): boolean {
  return useContext().panel;
}

/** Hear the agent's calls to one of the plugin's tools. */
export function useToolCall(tool: string, handler: (args: any) => void): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => caretaker.onToolCall((name, args) => name === tool && latest.current(args)), [tool]);
}
