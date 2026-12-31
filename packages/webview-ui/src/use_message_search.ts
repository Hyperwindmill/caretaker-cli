import { useEffect, useState } from 'react';
import type { ChatMatch } from './bridge.js';

const WAIT_MS = 250;
/** One letter is in every conversation. */
const MIN_CHARS = 2;

export interface MessageSearch {
  matches: ChatMatch[];
  /** There are older ones, not listed. */
  more: boolean;
  /** The answer to what is now in the box has not come. */
  waiting: boolean;
}

const NONE: MessageSearch = { matches: [], more: false, waiting: false };

/** Searches the messages when the typing stops. Meanwhile the last results stay. */
export function useMessageSearch(query: string, agentId: string): MessageSearch {
  const [state, setState] = useState(NONE);
  const text = query.trim();
  useEffect(() => {
    if (text.length < MIN_CHARS) {
      setState(NONE);
      return;
    }
    setState((s) => ({ ...s, waiting: true }));
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: text, ...(agentId ? { agentId } : {}) });
        const res = await fetch(`/api/chats/search?${params}`, { signal: stop.signal });
        const found = res.ok ? await res.json() : NONE;
        if (!stop.signal.aborted) setState({ matches: found.matches, more: found.more, waiting: false });
      } catch {
        if (!stop.signal.aborted) setState(NONE);
      }
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [text, agentId]);
  return state;
}
