import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GitIcon } from './icons.js';

export interface GitHead {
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

export const nameOf = (head: GitHead) => head.branch ?? head.commit ?? '';

/** The branch checked out where a conversation works. */
export function ChatBranch({ dir, refresh, worktree }: {
  dir: string;
  refresh: unknown;
  /** Its branch when it was made, shown until git answers. */
  worktree?: { branch: string };
}) {
  const { t } = useTranslation();
  const head = useGitHead(dir, refresh);
  const name = head ? nameOf(head) : worktree?.branch;
  if (!name) return null;
  return (
    <span
      className={`app__chat-header-place ${worktree ? 'app__chat-header-place--on' : ''}`}
      title={t(worktree ? 'chat.worktreeHint' : head?.branch ? 'chat.branchHint' : 'chat.noBranchHint', { dir, branch: name })}
    >
      <GitIcon size={13} />
      <span className="app__chat-header-branch">{name}</span>
    </span>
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
