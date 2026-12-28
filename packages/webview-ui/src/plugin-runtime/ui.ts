// `@caretaker/ui`: what a plugin page written with React imports.

import { useSyncExternalStore } from 'react';
import type { SessionState } from '../plugin_frames.js';
import { caretaker } from './channel.js';

/** The open chat session. Needs the `session:state` permission; without it the
 *  session always looks idle. */
export function useSession(): { state: SessionState } {
  const context = useSyncExternalStore(caretaker.subscribe, caretaker.getContext);
  return context.session ?? IDLE;
}

const IDLE = { state: 'idle' as const };
