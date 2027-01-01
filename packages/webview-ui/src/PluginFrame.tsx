import { memo, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { PluginPage } from './bridge.js';
import {
  listenToFrame,
  pageContext,
  readPageMessage,
  takeToolCalls,
  type PageReply,
  type SelectOption,
  type SessionState,
} from './plugin_frames.js';
import { useTheme } from './theme.js';

export interface PluginFrameProps {
  page: PluginPage;
  className?: string;
  sessionState: SessionState;
  options: Record<string, SelectOption[]>;
  choices: Record<string, string>;
  filesVersion: number;
  /** The chat's panel is on screen. */
  panelOpen: boolean;
  onOptions: (key: string, options: SelectOption[]) => void;
  onInstructions: (page: string, text: string) => void;
  onFilesChanged: () => void;
}

/** Ask the server for the page's files: only it knows what the page may touch. */
async function requestFiles(page: PluginPage, request: Record<string, unknown>): Promise<Pick<PageReply, 'result' | 'error'>> {
  try {
    const res = await fetch(`${page.src.split('?')[0]}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const body = await res.json();
    return res.ok ? { result: body.result } : { error: { code: body.code ?? 'failed', message: body.error ?? 'Failed.' } };
  } catch (err) {
    return { error: { code: 'failed', message: String(err) } };
  }
}

/** A plugin's page. The sandbox gives it no origin, hence the "*" targets: what
 *  is posted is only what the user approved for this page. The callbacks must
 *  be stable. */
export const PluginFrame = memo(function PluginFrame({
  page,
  className,
  sessionState,
  options,
  choices,
  filesVersion,
  panelOpen,
  onOptions,
  onInstructions,
  onFilesChanged,
}: PluginFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const { language } = useTranslation().i18n;
  const theme = useTheme();
  const isScene = page.point === 'ui.backdrop';
  const context = useMemo(
    () => pageContext(page, { state: sessionState, options, choices, files: filesVersion, language, theme, panel: panelOpen }),
    [language, theme, panelOpen, page, sessionState, options, choices, filesVersion],
  );
  const latest = useRef(context);

  useEffect(() => {
    const frame = ref.current?.contentWindow;
    if (!frame) return;
    const stopListening = listenToFrame(frame, (data) => {
      const msg = readPageMessage(data);
      if (msg?.type === 'ready') frame.postMessage(latest.current, '*');
      if (msg?.type === 'options') {
        const select = page.selects.find((s) => s.id === msg.select);
        if (select) onOptions(select.key, msg.options);
      }
      if (msg?.type === 'instructions' && page.permissions.includes('session:instructions')) onInstructions(page.key, msg.text);
      if (msg?.type === 'files') {
        void requestFiles(page, msg.request).then((answer) => {
          frame.postMessage({ caretaker: 1, type: 'reply', id: msg.id, ...answer } satisfies PageReply, '*');
          if (!answer.error && (msg.request.op === 'write' || msg.request.op === 'remove')) onFilesChanged();
        });
      }
    });
    const stopCalls = takeToolCalls(page.key, (call) => frame.postMessage(call, '*'));
    return () => {
      stopListening();
      stopCalls();
    };
  }, [page, onOptions, onInstructions, onFilesChanged]);

  useEffect(() => {
    latest.current = context;
    ref.current?.contentWindow?.postMessage(context, '*');
  }, [context]);

  return (
    <iframe
      ref={ref}
      className={className}
      src={page.src}
      title={page.label ?? page.plugin}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      tabIndex={isScene ? -1 : undefined}
      aria-hidden={isScene || undefined}
    />
  );
});
