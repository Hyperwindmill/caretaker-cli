import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GitIcon } from './icons.js';
import { errorOf } from './server_text.js';

interface GitHead {
  branch?: string;
  commit?: string;
  /** Files not committed, when asked. */
  changes?: number;
}

/** What is checked out in `dir`, null when it is not in a repository. Asked again
 *  when `refresh` changes, since the agent may move to another branch, and when
 *  the window gets the focus, since the user may too. */
export function useGitHead(dir: string, refresh: unknown, changes = false): GitHead | null {
  const [found, setFound] = useState<{ dir: string; head: GitHead | null } | null>(null);
  useEffect(() => {
    if (!dir) return;
    const stop = new AbortController();
    const ask = () =>
      void fetch(`/api/git/head?dir=${encodeURIComponent(dir)}${changes ? '&changes=1' : ''}`, { signal: stop.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((body) => body && setFound({ dir, head: body.head ?? null }))
        .catch(() => {});
    const soon = setTimeout(ask, 200);
    window.addEventListener('focus', ask);
    return () => {
      stop.abort();
      clearTimeout(soon);
      window.removeEventListener('focus', ask);
    };
  }, [dir, refresh, changes]);
  return found?.dir === dir ? found.head : null;
}

const nameOf = (head: GitHead) => head.branch ?? head.commit ?? '';

/** The branch a conversation works on and, when it has a worktree, the way to close it. */
export function ChatBranch({
  dir,
  refresh,
  worktree,
  chat,
  busy,
}: {
  dir: string;
  refresh: unknown;
  /** Its branch when it was made, shown until git answers. */
  worktree?: { branch: string };
  chat?: { id: string; agentId?: string };
  /** The agent is at work. */
  busy: boolean;
}) {
  const { t } = useTranslation();
  const head = useGitHead(dir, refresh);
  const [asking, setAsking] = useState(false);
  const name = head ? nameOf(head) : worktree?.branch;
  if (!name && !asking) return null;
  return (
    <>
      {name && (
        <span
          className={`app__chat-header-place ${worktree ? 'app__chat-header-place--on' : ''}`}
          title={t(worktree ? 'chat.worktreeHint' : head?.branch ? 'chat.branchHint' : 'chat.noBranchHint', { dir, branch: name })}
        >
          <GitIcon size={13} />
          <span className="app__chat-header-branch">{name}</span>
        </span>
      )}
      {worktree && chat && (
        <button type="button" className="app__chat-header-place app__chat-header-link" disabled={busy} onClick={() => setAsking(true)}>
          {t('chat.worktreeClose')}
        </button>
      )}
      {/* It outlives the worktree: it says how it went. */}
      {asking && chat && <CloseWorktree chat={chat} branch={worktree?.branch ?? ''} onEnd={() => setAsking(false)} />}
    </>
  );
}

function CloseWorktree({ chat, branch, onEnd }: { chat: { id: string; agentId?: string }; branch: string; onEnd: () => void }) {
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
    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(chat.agentId ?? '')}/${encodeURIComponent(chat.id)}/worktree/close`, { method: 'POST' });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(errorOf(body) ?? `HTTP ${res.status}`);
      setState({ step: 'done', ...body });
    } catch (err) {
      setState({ step: 'failed', error: err instanceof Error ? err.message : String(err) });
    }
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

/** Whether a new conversation in `dir` gets a worktree, where there is a repository. */
export function WorktreeChoice({ dir, on, onChange }: { dir: string; on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  const head = useGitHead(dir, on, on);
  if (!head) return null;
  return (
    <>
      <label className={`new-chat-bar__btn ${on ? 'new-chat-bar__btn--on' : ''}`} title={t('chat.worktreeChoiceHint')}>
        <GitIcon size={14} />
        <select
          aria-label={t('chat.branchChoice')}
          value={on ? 'worktree' : 'here'}
          onChange={(e) => onChange(e.target.value === 'worktree')}
        >
          <option value="here">{t('chat.branchHere', { branch: nameOf(head) })}</option>
          {head.commit && <option value="worktree">{t('chat.branchWorktree')}</option>}
        </select>
      </label>
      {on && !!head.changes && <span className="new-chat-bar__note">{t('chat.worktreeChanges', { count: head.changes })}</span>}
    </>
  );
}
