import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionSummary } from './bridge.js';
import type { GitHead } from './ChatBranch.js';
import { WarningIcon } from './icons.js';
import { errorOf } from './server_text.js';

/** `error`: why it did not go. */
async function ask(chat: SessionSummary, what: 'close' | 'leave' | 'enter'): Promise<{ body?: any; error?: string }> {
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(chat.agentId ?? '')}/${encodeURIComponent(chat.id)}/worktree/${what}`, { method: 'POST' });
    const body = await res.json().catch(() => null);
    return res.ok ? { body } : { error: errorOf(body) ?? `HTTP ${res.status}` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** In the chat's panel: how a saved conversation moves between its folder and a
 *  worktree, and the way to close the worktree it has. A new one is made by the
 *  next message; the one that is there is a step away. */
export function WorktreeControls({ chat, head, busy, next, onNext }: {
  chat: SessionSummary;
  /** What is checked out where it works, null when that is not in a repository. */
  head: GitHead | null;
  /** The agent is at work. */
  busy: boolean;
  /** It gets a new worktree with the next message. */
  next: boolean;
  /** Absent where a conversation that has begun cannot move. */
  onNext?: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const { worktree, leftWorktree: left } = chat;
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');
  const stuck = busy || moving;

  const move = async (where: 'leave' | 'enter') => {
    setMoving(true);
    setError((await ask(chat, where)).error ?? '');
    setMoving(false);
  };
  const button = (text: string, act: () => void, kind = 'secondary', disabled = false) => (
    <button type="button" className={`btn btn--${kind}`} disabled={disabled} onClick={act}>
      {text}
    </button>
  );
  const lost = !!head?.changes && (
    <p className="compaction-warning">
      <WarningIcon size={13} />
      <span>{t('chat.worktreeChanges', { count: head.changes })}</span>
    </p>
  );

  return (
    <>
      {!worktree && !left && onNext && (next || head?.commit) && (
        next ? (
          <>
            <p>{t('details.moveNext')}</p>
            {!busy && lost}
            <div className="chat-details__buttons">{button(t('details.moveUndo'), () => onNext(false))}</div>
          </>
        ) : asking ? (
          <>
            <p>{t('chat.worktreeChoiceHint')}</p>
            {lost}
            <p>{t('details.moveWhen')}</p>
            <div className="chat-details__buttons">
              {button(t('common.cancel'), () => setAsking(false))}
              {button(t('details.moveDo'), () => { setAsking(false); onNext(true); }, 'primary')}
            </div>
          </>
        ) : (
          <div className="chat-details__buttons">{button(t('details.move'), () => setAsking(true))}</div>
        )
      )}
      {left && <p>{t('details.left', { branch: left.branch })}</p>}
      {(worktree || left) && (
        <div className="chat-details__buttons">
          {onNext && button(t(worktree ? 'details.goBack' : 'details.goIn'), () => void move(worktree ? 'leave' : 'enter'), 'secondary', stuck)}
          {button(t('chat.worktreeClose'), () => setClosing(true), 'secondary', stuck)}
        </div>
      )}
      {error && <p className="chat-details__error">{error}</p>}
      {/* It outlives the worktree: it says how it went. */}
      {closing && <CloseWorktree chat={chat} branch={(worktree ?? left)?.branch ?? ''} onEnd={() => setClosing(false)} />}
    </>
  );
}

function CloseWorktree({ chat, branch, onEnd }: { chat: SessionSummary; branch: string; onEnd: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ step: 'ask' | 'closing' } | { step: 'done'; branch: string; notes: string[] } | { step: 'failed'; error: string }>({ step: 'ask' });
  const closing = state.step === 'closing';
  const end = () => !closing && onEnd();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && end();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const close = async () => {
    setState({ step: 'closing' });
    const { body, error } = await ask(chat, 'close');
    setState(error !== undefined ? { step: 'failed', error } : { step: 'done', ...body });
  };

  return (
    <div className="app__confirm-overlay" onClick={end}>
      <div className="app__confirm-dialog app__confirm-dialog--wide" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="app__confirm-title">{t(state.step === 'done' ? 'chat.worktreeClosed' : 'chat.worktreeClose')}</div>
        <p className="app__confirm-message">
          {state.step === 'done'
            ? t('chat.worktreeClosedText', { branch: state.branch })
            : state.step === 'failed'
              ? state.error
              : t('chat.worktreeCloseText', { branch })}
        </p>
        {state.step === 'done' && state.notes.length > 0 && (
          <>
            <p className="app__confirm-message">{t('chat.worktreeTeardownFailed')}</p>
            <pre className="app__confirm-output">{state.notes.join('\n\n')}</pre>
          </>
        )}
        <div className="app__confirm-buttons">
          {state.step === 'ask' || closing ? (
            <>
              <button className="app__confirm-btn" disabled={closing} onClick={end}>{t('common.cancel')}</button>
              <button className="app__confirm-btn app__confirm-btn--primary" disabled={closing} onClick={() => void close()}>
                {t(closing ? 'chat.worktreeClosing' : 'chat.worktreeClose')}
              </button>
            </>
          ) : (
            <button className="app__confirm-btn" onClick={end}>{t('common.close')}</button>
          )}
        </div>
      </div>
    </div>
  );
}
