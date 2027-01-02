// What is pure in the terminal's tab: keys, colours, the text of a selection.

import type { Theme } from './theme.js';

/** What a key of the row under the terminal sends. `app`: the program asked for
 *  the arrows in their other form. */
export function keyCode(key: 'esc' | 'tab' | 'up' | 'down' | 'left' | 'right', app: boolean): string {
  if (key === 'esc') return '\x1b';
  if (key === 'tab') return '\t';
  return `\x1b${app ? 'O' : '['}${{ up: 'A', down: 'B', right: 'C', left: 'D' }[key]}`;
}

/** A character typed with Ctrl held, as a terminal gets it; others as they are. */
export function withCtrl(data: string): string {
  if (data.length !== 1) return data;
  const code = data.toUpperCase().charCodeAt(0);
  if (data === ' ') return '\0';
  return code >= 64 && code <= 95 ? String.fromCharCode(code - 64) : data;
}

/** A selection for the message box, quoted so that nothing in it is markup. */
export function quoted(selection: string): string {
  const text = selection.replace(/[ \t]+$/gm, '').replace(/^\n+|\s+$/g, '');
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}\n${fence}\n`;
}

/** The sixteen colours, readable on each theme's background. */
export const PALETTE: Record<Theme, Record<string, string>> = {
  dark: {
    black: '#3f4451', red: '#f2777a', green: '#8ccf7e', yellow: '#e5c76b', blue: '#67b0e8', magenta: '#c792ea', cyan: '#6cbfbf', white: '#d4d4d8',
    brightBlack: '#7f8490', brightRed: '#ff8f92', brightGreen: '#a6e3a1', brightYellow: '#f9e2af', brightBlue: '#89c4f4', brightMagenta: '#ddb6f2', brightCyan: '#94e2d5', brightWhite: '#ffffff',
    selectionBackground: '#3b82f666',
  },
  light: {
    black: '#24292f', red: '#c0262d', green: '#1a7f37', yellow: '#8a6100', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
    brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#116329', brightYellow: '#6f4e00', brightBlue: '#0550ae', brightMagenta: '#6639ba', brightCyan: '#0f5f66', brightWhite: '#8c959f',
    selectionBackground: '#3b82f640',
  },
};
