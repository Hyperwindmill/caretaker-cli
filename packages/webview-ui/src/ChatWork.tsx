import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionSummary } from './bridge.js';
import { TaskMerge } from './TaskMerge.js';
import { TaskRequest } from './TaskRequest.js';

const branchOf = (chat: SessionSummary) => chat.worktree?.branch ?? chat.leftWorktree?.branch ?? chat.closedBranch;

/** What can be done with the branch of a conversation's worktree, open or closed:
 *  merging it into the folder, or a pull request. Nothing where there is none. */
export function ChatWork({ chat, busy }: {
  chat: SessionSummary;
  /** The agent is at work: nothing can be done meanwhile. */
  busy: boolean;
}) {
  const [looks, setLooks] = useState(0);
  const branch = branchOf(chat);
  // Also after either of the two: it may have committed something.
  const look = useCallback(() => setLooks((n) => n + 1), []);
  useEffect(() => {
    if (!branch) return;
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [branch, look]);
  if (!branch) return null;
  const of = `/api/chats/${encodeURIComponent(chat.agentId ?? '')}/${encodeURIComponent(chat.id)}`;
  const again = `${branch} ${!!chat.worktree} ${!!chat.leftWorktree} ${busy} ${looks}`;
  return (
    // Kept while the agent works, with the words being written.
    <div className="chat-work" hidden={busy}>
      <TaskMerge of={of} again={again} onDone={look} />
      <TaskRequest of={of} again={again} onDone={look} />
    </div>
  );
}

/** The same in a dialog, behind a button of the title bar. */
export function ChatWorkButton({ chat, busy }: { chat: SessionSummary; busy: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const branch = branchOf(chat);
  if (!branch) return null;
  return (
    <>
      <button type="button" className="app__chat-header-place app__chat-header-link" disabled={busy} onClick={() => setOpen(true)}>
        {t('chat.branchWork')}
      </button>
      {open && (
        <div className="app__confirm-overlay">
          <div className="app__confirm-dialog app__confirm-dialog--wide" role="dialog" aria-modal="true" aria-label={t('chat.branchWorkTitle')}>
            <div className="app__confirm-title">{t('chat.branchWorkTitle')}</div>
            <p className="app__confirm-message">{branch}</p>
            <ChatWork chat={chat} busy={busy} />
            <div className="app__confirm-buttons">
              <button className="app__confirm-btn" onClick={() => setOpen(false)}>{t('common.close')}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
