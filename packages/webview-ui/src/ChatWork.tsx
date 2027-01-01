import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionSummary } from './bridge.js';
import { TaskMerge } from './TaskMerge.js';
import { TaskRequest } from './TaskRequest.js';

const branchOf = (chat: SessionSummary) => chat.worktree?.branch ?? chat.leftWorktree?.branch ?? chat.closedBranch;

/** What can be done with the branch of a conversation's worktree, open or closed:
 *  merging it into the folder, or a pull request. Nothing where there is none. */
export function ChatWork({ chat, busy, shown, onDone }: {
  chat: SessionSummary;
  /** The agent is at work: nothing can be done meanwhile. */
  busy: boolean;
  /** On screen: looking at the repository and its remote has a cost. */
  shown: boolean;
  /** Merged, or sent: something may have been committed. */
  onDone: () => void;
}) {
  const [looks, setLooks] = useState(0);
  const branch = branchOf(chat);
  // Also after either of the two: it may have committed something.
  const look = useCallback(() => setLooks((n) => n + 1), []);
  const done = () => {
    look();
    onDone();
  };
  useEffect(() => {
    if (!branch || !shown) return;
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [branch, shown, look]);
  const of = `/api/chats/${encodeURIComponent(chat.agentId ?? '')}/${encodeURIComponent(chat.id)}`;
  // Null until it is first on screen; then as it was when last there.
  const again = useRef<string | null>(null);
  if (shown) again.current = `${branch} ${!!chat.worktree} ${!!chat.leftWorktree} ${busy} ${looks}`;
  if (!branch || again.current === null) return null;
  return (
    // Kept while the agent works, with the words being written.
    <div className="chat-work" hidden={busy}>
      <TaskMerge of={of} again={again.current} onDone={done} />
      <TaskRequest of={of} again={again.current} onDone={done} />
    </div>
  );
}
