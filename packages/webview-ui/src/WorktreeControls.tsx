import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionSummary } from './bridge.js';
import { useGitHead } from './ChatBranch.js';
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

/** Where a saved conversation works, its folder or a worktree, and the way to
 *  close the worktree it has. A new one is made by the next message; the one that
 *  is there is a step away. */
export function WorktreeControls({ chat, dir, busy, next, onNext }: {
  chat: SessionSummary;
  /** Where it works now. */
  dir: string;
  /** The agent is at work. */
  busy: boolean;
  /** It gets a new worktree with the next message. */
  next: boolean;
  /** Absent where a conversation that has begun cannot move. */
  onNext?: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const { worktree, leftWorktree: left } = chat;
  const head = useGitHead(dir, next, next);
  const [closing, setClosing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');

  const choose = async (place: string) => {
    setError('');
    if (!worktree && !left) return onNext!(place === 'worktree');
    setMoving(true);
    setError((await ask(chat, worktree ? 'leave' : 'enter')).error ?? '');
    setMoving(false);
  };

  return (
    <>
      {onNext && (worktree || left || head?.commit) && (
        <label className={`app__chat-header-place app__chat-header-mode ${worktree || next ? 'app__chat-header-place--on' : ''}`}>
          <select
            aria-label={t('chat.worktreePlace')}
            title={worktree || left ? undefined : t('chat.worktreeChoiceHint')}
            value={worktree || next ? 'worktree' : 'here'}
            disabled={busy || moving}
            onChange={(e) => void choose(e.target.value)}
          >
            <option value="here">{t('chat.placeFolder')}</option>
            <option value="worktree">{t(worktree || left ? 'chat.placeWorktree' : 'chat.branchWorktree')}</option>
          </select>
        </label>
      )}
      {next && !busy && (
        <span className="app__chat-header-place">
          {[t('chat.worktreeNext'), head?.changes ? t('chat.worktreeChanges', { count: head.changes }) : ''].filter(Boolean).join(' · ')}
        </span>
      )}
      {error && <span className="app__chat-header-place app__chat-header-place--failed">{error}</span>}
      {(worktree || left) && (
        <button type="button" className="app__chat-header-place app__chat-header-link" disabled={busy || moving} onClick={() => setClosing(true)}>
          {t('chat.worktreeClose')}
        </button>
      )}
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
