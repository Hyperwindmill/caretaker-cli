import { memo, useEffect, useRef } from 'react';
import type { PluginPage } from './bridge.js';
import { listenToFrame, pageContext, type SessionState } from './plugin_frames.js';

/** A plugin's page. The sandbox gives it no origin, hence the "*" targets: what
 *  is posted is only what the user approved for this page. */
export const PluginFrame = memo(function PluginFrame({
  page,
  className,
  sessionState,
}: {
  page: PluginPage;
  className?: string;
  sessionState: SessionState;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const context = useRef(pageContext(page.permissions, sessionState));

  useEffect(() => {
    const frame = ref.current?.contentWindow;
    if (!frame) return;
    return listenToFrame(frame, (data) => {
      const msg = data as { caretaker?: unknown; type?: unknown } | null;
      if (msg?.caretaker === 1 && msg.type === 'ready') frame.postMessage(context.current, '*');
    });
  }, []);

  useEffect(() => {
    context.current = pageContext(page.permissions, sessionState);
    ref.current?.contentWindow?.postMessage(context.current, '*');
  }, [page.permissions, sessionState]);

  return (
    <iframe
      ref={ref}
      className={className}
      src={page.src}
      title={page.plugin}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      tabIndex={-1}
      aria-hidden
    />
  );
});
