// A terminal of the conversation, drawn here and kept by the server: this is
// one of the windows that may show it.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { HostToView, TerminalSummary, ViewToHost } from './bridge.js';
import { QuoteIcon, SpinnerIcon, WarningIcon } from './icons.js';
import { serverText } from './server_text.js';
import { keyCode, PALETTE, quoted, withCtrl } from './terminal_keys.js';
import { useTheme, type Theme } from './theme.js';
import { useTouch } from './use_narrow.js';

/** The server is told how much is drawn once for so many characters. */
const TELL_EVERY = 50_000;

const windows = /Win/.test(typeof navigator === 'undefined' ? '' : navigator.platform);

/** The colours of the panel around it. */
function themeOf(box: HTMLElement, theme: Theme): ITheme {
  const { color, backgroundColor } = getComputedStyle(box);
  return { ...PALETTE[theme], background: backgroundColor, foreground: color, cursor: color, cursorAccent: backgroundColor };
}

/** Programs also ask the terminal things. The server answers, once for all the
 *  windows; what only a window knows, the colours, the one in use answers. */
function leaveAnswers(term: Terminal): void {
  const yes = () => true;
  for (const id of [
    { final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' },
    { final: 'n' }, { prefix: '?', final: 'n' },
    { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' },
  ]) term.parser.registerCsiHandler(id, yes);
  term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, yes);
  for (const colour of [4, 10, 11, 12]) term.parser.registerOscHandler(colour, (data) => data.endsWith('?') && !document.hasFocus());
}

export function TerminalTab({ terminal, hidden, onQuote, postMessage }: {
  terminal: TerminalSummary;
  hidden: boolean;
  /** What is selected, for the message box. */
  onQuote: (text: string) => void;
  postMessage: (msg: ViewToHost) => void;
}) {
  const { t } = useTranslation();
  const { id } = terminal;
  const theme = useTheme();
  const touch = useTouch();
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<() => void>(() => {});
  const [selected, setSelected] = useState(false);
  const [ctrl, setCtrl] = useState(false);
  const held = useRef(false);
  held.current = ctrl;

  useEffect(() => {
    const at = box.current!;
    const style = getComputedStyle(at);
    const made = new Terminal({
      theme: themeOf(at, theme),
      fontFamily: style.fontFamily,
      fontSize: parseFloat(style.fontSize),
      scrollback: 5000,
      cursorBlink: true,
      minimumContrastRatio: 4.5,
      allowProposedApi: true,
      macOptionIsMeta: true,
    });
    term.current = made;
    const fitter = new FitAddon();
    made.loadAddon(fitter);
    made.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, '_blank', 'noopener')));
    leaveAnswers(made);
    made.open(at);
    made.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey) return true;
      const key = e.key.toLowerCase();
      // As terminals do on each system; the browser pastes by itself.
      if (key === 'v' && (e.shiftKey || windows)) return false;
      if (key === 'c' && (e.shiftKey || (windows && made.hasSelection()))) {
        e.preventDefault();
        document.execCommand('copy');
        if (!e.shiftKey) made.clearSelection();
        return false;
      }
      return true;
    });
    made.onData((data) => {
      postMessage({ type: 'terminalInput', id, data: held.current ? withCtrl(data) : data });
      // Not for what the terminal says by itself, such as that it has the focus.
      if (data.length === 1) setCtrl(false);
    });
    made.onSelectionChange(() => setSelected(made.hasSelection()));

    let begun = false;
    fit.current = () => {
      const size = begun && at.offsetWidth > 0 ? fitter.proposeDimensions() : undefined;
      if (size && (size.cols !== made.cols || size.rows !== made.rows)) postMessage({ type: 'terminalResize', id, ...size });
    };
    let untold = 0;
    const draw = (data: string, tell = false) =>
      made.write(data, () => {
        untold += data.length;
        if (!tell && untold < TELL_EVERY) return;
        postMessage({ type: 'terminalDrawn', id, chars: untold });
        untold = 0;
      });
    const onMessage = (e: MessageEvent<unknown>) => {
      const msg = e.data as HostToView | null;
      if (msg?.type !== 'terminalEvent' || msg.id !== id) return;
      const { event } = msg;
      if (event.kind === 'data') return draw(event.data);
      if (event.kind === 'size') return made.resize(event.cols, event.rows);
      made.reset();
      made.resize(event.cols, event.rows);
      draw(event.data, true);
      begun = true;
      fit.current();
    };
    window.addEventListener('message', onMessage);
    // Another window may have given it its own size meanwhile.
    const onFocus = () => fit.current();
    window.addEventListener('focus', onFocus);
    at.addEventListener('focusin', onFocus);
    // A finger moves it as the wheel does, also for the programs that follow the wheel.
    let finger: number | null = null;
    const onTouch = (e: TouchEvent) => {
      const point = e.touches.length === 1 ? e.touches[0] : null;
      if (e.type !== 'touchmove' || !point || finger === null) {
        finger = point?.clientY ?? null;
        return;
      }
      e.preventDefault();
      const line = at.clientHeight / made.rows;
      const lines = Math.trunc((finger - point.clientY) / line);
      if (lines === 0) return;
      finger -= lines * line;
      if (made.buffer.active.type === 'normal' && made.modes.mouseTrackingMode === 'none') made.scrollLines(lines);
      else {
        const { clientX, clientY } = point;
        made.element?.dispatchEvent(new WheelEvent('wheel', { deltaY: lines * line, clientX, clientY, bubbles: true, cancelable: true }));
      }
    };
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) at.addEventListener(type, onTouch, { passive: false });
    const sizes = new ResizeObserver(() => fit.current());
    sizes.observe(at);
    postMessage({ type: 'watchTerminal', id });
    return () => {
      postMessage({ type: 'unwatchTerminal', id });
      sizes.disconnect();
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', onFocus);
      term.current = null;
      made.dispose();
    };
  }, [id]);

  useEffect(() => {
    if (term.current && box.current) term.current.options.theme = themeOf(box.current, theme);
  }, [theme]);

  // On a touch screen that would open the keyboard.
  useEffect(() => {
    if (!hidden && !touch) term.current?.focus();
  }, [hidden, touch]);

  const key = (name: Parameters<typeof keyCode>[0]) => () =>
    postMessage({ type: 'terminalInput', id, data: keyCode(name, term.current?.modes.applicationCursorKeysMode ?? false) });
  const button = (label: string, act: () => void, pressed?: boolean) => (
    <button
      aria-pressed={pressed}
      // The terminal keeps the focus, and the phone its keyboard.
      onPointerDown={(e) => e.preventDefault()}
      onClick={act}
    >
      {label}
    </button>
  );

  return (
    <div className="terminal-tab" hidden={hidden}>
      {terminal.state === 'starting' && (
        <p className="terminal-tab__note">
          <SpinnerIcon className="tool__spinner" size={14} /> {t(terminal.docker ? 'terminal.startingDocker' : 'terminal.starting')}
        </p>
      )}
      {terminal.state === 'ended' && (
        <p className="terminal-tab__note terminal-tab__note--ended" role="alert">
          <WarningIcon size={14} />
          <span>{terminal.error ? serverText(terminal.error.message, terminal.error) : t('terminal.ended', { code: terminal.exitCode })}</span>
        </p>
      )}
      <div className="terminal-tab__screen" ref={box} />
      {selected && (
        <button
          className="terminal-tab__quote"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            onQuote(quoted(term.current?.getSelection() ?? ''));
            term.current?.clearSelection();
          }}
        >
          <QuoteIcon size={14} /> {t('terminal.quote')}
        </button>
      )}
      {touch && (
        <div className="terminal-tab__keys">
          {button('Esc', key('esc'))}
          {button('Tab', key('tab'))}
          {button('Ctrl', () => setCtrl(!ctrl), ctrl)}
          {button('←', key('left'))}
          {button('↓', key('down'))}
          {button('↑', key('up'))}
          {button('→', key('right'))}
        </div>
      )}
    </div>
  );
}
