import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CloseIcon } from './icons.js';

/** An image of a message; a click shows it on the whole screen. */
export function AttachedImage({ src, name }: { src: string; name: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="bubble__attachment-open" title={t('chat.enlargeImage')} onClick={() => setOpen(true)}>
        <img className="bubble__attachment-img" src={src} alt={name} />
      </button>
      {open && <ImageView src={src} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Whole at first; a click enlarges it around that point, another puts it back.
 *  The installed app has no pinch, so this is how it is looked at closely. */
function ImageView({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => dialog.current?.showModal(), []);

  const point = useRef({ x: 0, y: 0 });
  const toggle = (e: MouseEvent<HTMLImageElement>) => {
    if (width !== null) return setWidth(null);
    const box = e.currentTarget.getBoundingClientRect();
    point.current = { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
    setWidth(Math.max(e.currentTarget.naturalWidth, box.width * 2.5));
  };
  useEffect(() => {
    const view = dialog.current?.firstElementChild;
    if (width === null || !view) return;
    view.scrollTo({
      left: point.current.x * view.scrollWidth - view.clientWidth / 2,
      top: point.current.y * view.scrollHeight - view.clientHeight / 2,
      behavior: 'instant',
    });
  }, [width]);

  return (
    <dialog ref={dialog} className="image-view" aria-label={name} onClose={onClose}>
      <div className="image-view__scroll" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <img
          className={width === null ? 'image-view__whole' : 'image-view__large'}
          style={width === null ? undefined : { width }}
          src={src}
          alt={name}
          onClick={toggle}
        />
      </div>
      <button type="button" className="image-view__close" aria-label={t('common.close')} onClick={onClose}>
        <CloseIcon size={20} />
      </button>
    </dialog>
  );
}
