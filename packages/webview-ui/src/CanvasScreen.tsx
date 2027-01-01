// The Canvas section: what the user saved, from any conversation.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CanvasSummary, HostToView } from './bridge.js';
import { CanvasPanel } from './CanvasPanel.js';
import { CanvasIcon } from './icons.js';
import { dateLocale } from './i18n/index.js';

/** `onPick`: a canvas was chosen from the list. */
export function CanvasScreen({ onPick }: { onPick: () => void }) {
  const { t } = useTranslation();
  const [canvases, setCanvases] = useState<CanvasSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    let current = 0;
    const load = async () => {
      const mine = ++current;
      try {
        const res = await fetch('/api/canvases');
        if (!res.ok) throw new Error(String(res.status));
        const list = (await res.json()) as CanvasSummary[];
        if (mine !== current) return;
        setCanvases(list);
        setFailed(false);
      } catch {
        if (mine === current) setFailed(true);
      }
    };
    const onMessage = (event: MessageEvent<unknown>) => {
      if ((event.data as HostToView | null)?.type === 'canvasesChanged') void load();
    };
    void load();
    window.addEventListener('message', onMessage);
    return () => {
      current = -1;
      window.removeEventListener('message', onMessage);
    };
  }, []);

  const tabs = openIds.flatMap((id) => canvases?.find((c) => c.id === id) ?? []);
  const show = (id: string) => {
    setOpenIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    setActiveId(id);
  };

  return (
    <div className="canvas-screen">
      <aside className="canvas-screen__list">
        <h2>{t('canvas.section')}</h2>
        {failed && <p className="canvas-screen__hint">{t('canvas.loadFailed')}</p>}
        {canvases?.length === 0 && <p className="canvas-screen__hint">{t('canvas.sectionEmpty')}</p>}
        {canvases?.map((c) => (
          <button
            key={c.id}
            className={`canvas-screen__item${tabs.length > 0 && activeId === c.id ? ' canvas-screen__item--active' : ''}`}
            onClick={() => {
              show(c.id);
              onPick();
            }}
          >
            <CanvasIcon size={15} />
            <span className="canvas-screen__name">{c.name}</span>
            <time dateTime={c.updatedAt}>{new Date(c.updatedAt).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' })}</time>
          </button>
        ))}
      </aside>
      <div className="canvas-screen__view">
        {tabs.length > 0 ? (
          <CanvasPanel
            tabs={tabs}
            activeId={activeId}
            onActivate={setActiveId}
            onClose={(id) => setOpenIds((ids) => ids.filter((i) => i !== id))}
          />
        ) : (
          (canvases?.length ?? 0) > 0 && <p className="canvas-screen__hint">{t('canvas.sectionHint')}</p>
        )}
      </div>
    </div>
  );
}
