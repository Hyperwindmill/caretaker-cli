// What a terminal shows, kept without a browser: the output is run through a
// terminal emulator, so that a window that comes later gets the screen as it is
// and the agent reads plain text, with colours gone and progress bars settled.

import { createRequire } from 'node:module';
import type { SerializeAddon } from '@xterm/addon-serialize';
import type { IBufferLine, Terminal } from '@xterm/headless';

/** Lines kept above the screen. */
export const SCROLLBACK = 5000;

export interface Screen {
  write: (data: string, done?: () => void) => void;
  resize: (cols: number, rows: number) => void;
  /** What writes all of it again in another terminal of the same size. */
  snapshot: () => string;
  /** As text, one entry for each line as it was written, not as it is wrapped. */
  lines: () => string[];
  /** A program took the whole window: `lines` are its screen only. */
  fullScreen: () => boolean;
  /** Older lines may be gone. */
  full: () => boolean;
  dispose: () => void;
}

/** `answer`: what the terminal replies to a program that asks it something. It
 *  is asked here and not of the windows, which may be none, or more than one. */
export function createScreen(cols: number, rows: number, answer: (data: string) => void): Screen {
  // CommonJS, with names Node cannot see from an import.
  const require = createRequire(import.meta.url);
  const { Terminal: Emulator } = require('@xterm/headless') as { Terminal: typeof Terminal };
  const { SerializeAddon: Serializer } = require('@xterm/addon-serialize') as { SerializeAddon: typeof SerializeAddon };
  const term = new Emulator({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
  const serializer = new Serializer();
  term.loadAddon(serializer as never);
  term.onData(answer);
  // The serializer leaves this out: a program that draws its own cursor would
  // have two in a window that comes later.
  let cursor = true;
  const shows = (to: boolean) => (params: (number | number[])[]) => {
    if (params.includes(25)) cursor = to;
    return false;
  };
  term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, shows(true));
  term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, shows(false));
  term.parser.registerEscHandler({ final: 'c' }, () => {
    cursor = true;
    return false;
  });

  return {
    write: (data, done) => term.write(data, done),
    resize: (c, r) => term.resize(c, r),
    snapshot: () => serializer.serialize() + (cursor ? '' : '\x1b[?25l'),
    lines: () => {
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buffer.length; i++) {
        const row = buffer.getLine(i) as IBufferLine;
        const wraps = buffer.getLine(i + 1)?.isWrapped ?? false;
        const text = row.translateToString(!wraps);
        if (row.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
        else lines.push(text);
      }
      while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop();
      return lines;
    },
    fullScreen: () => term.buffer.active.type === 'alternate',
    full: () => term.buffer.active.type === 'normal' && term.buffer.active.length >= SCROLLBACK + term.rows,
    dispose: () => term.dispose(),
  };
}
