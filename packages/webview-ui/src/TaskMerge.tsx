import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorOf } from './server_text.js';

/** As `GET /api/tasks/:id/merge` answers (cli lib/task_merge.ts). */
interface Preview {
  into: string;
  commit: string;
  commits: number;
  files: number;
  pushes: boolean;
}

async function ask<T>(taskId: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/merge`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorOf(body) ?? `HTTP ${res.status}`);
  return body as T;
}

/** The user's yes to the merge of a finished task. Once merged, the card above
 *  says so and this goes away. */
export function TaskMerge({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [merging, setMerging] = useState(false);

  const look = useCallback(
    () =>
      ask<Preview>(taskId).then(setPreview, (err: Error) => {
        setPreview(null);
        setError(err.message);
      }),
    [taskId],
  );
  useEffect(() => void look(), [look]);

  const merge = async ({ into, commit }: Preview) => {
    setMerging(true);
    setError('');
    try {
      await ask(taskId, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ into, commit }) });
    } catch (err) {
      setError((err as Error).message);
      setMerging(false);
      // What they say yes to next is what is there now.
      await look();
    }
  };

  const size = preview && [t('taskCard.merge.commits', { count: preview.commits }), t('taskCard.merge.files', { count: preview.files }), preview.pushes && t('taskCard.merge.pushes')];
  return (
    <div className="task-merge__ask">
      {preview && preview.commits === 0 && <span className="task-merge__size">{t('taskCard.merge.already', { into: preview.into })}</span>}
      {preview && preview.commits > 0 && (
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
