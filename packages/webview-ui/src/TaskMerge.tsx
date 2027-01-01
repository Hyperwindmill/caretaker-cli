import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorOf } from './server_text.js';

/** As `GET <of>/merge` answers (cli lib/task_merge.ts). */
interface Preview {
  into: string;
  commit: string;
  commits: number;
  files: number;
  pushes: boolean;
  /** Files not committed yet, in a conversation's worktree. */
  changes?: number;
}

async function ask<T>(of: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${of}/merge`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorOf(body) ?? `HTTP ${res.status}`);
  return body as T;
}

/** The user's yes to the merge of a finished task, or of a conversation's branch. */
export function TaskMerge({ of, again, onDone }: {
  /** The address of the task or conversation. */
  of: string;
  /** Looked at again when it changes. */
  again?: unknown;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [merging, setMerging] = useState(false);

  const look = useCallback(
    () =>
      ask<Preview | null>(of).then(setPreview, (err: Error) => {
        setPreview(null);
        setError(err.message);
      }),
    [of],
  );
  useEffect(() => {
    setError('');
    void look();
  }, [look, again]);

  const merge = async ({ into, commit, changes }: Preview) => {
    setMerging(true);
    setError('');
    try {
      await ask(of, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ into, commit, changes }) });
      onDone?.();
    } catch (err) {
      setError((err as Error).message);
    }
    setMerging(false);
    // What they say yes to next is what is there now.
    await look();
  };

  const some = !!preview && (preview.commits > 0 || !!preview.changes);
  const size = preview && [preview.commits > 0 && t('taskCard.merge.commits', { count: preview.commits }), preview.commits > 0 && t('taskCard.merge.files', { count: preview.files }), !!preview.changes && t('taskCard.merge.changes', { count: preview.changes }), preview.pushes && t('taskCard.merge.pushes')];
  return (
    <div className="task-merge__ask">
      {preview && !some && <span className="task-merge__size">{t('taskCard.merge.already', { into: preview.into })}</span>}
      {preview && some && (
        <>
          <button className="btn btn--primary btn--xs" disabled={merging} onClick={() => void merge(preview)}>
            {merging ? t('taskCard.merge.running') : t('taskCard.merge.button', { into: preview.into })}
          </button>
          <span className="task-merge__size">{size!.filter(Boolean).join(', ')}</span>
        </>
      )}
      {error && <span className="task-merge__error" role="alert">{error}</span>}
    </div>
  );
}
