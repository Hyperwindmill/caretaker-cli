// What the canvas tools share.

import type { Tool, ToolResult } from '../harness/tools/index.js';
import type { Canvas } from './store.js';

export const CANVAS_PREFIX = 'mcp__canvas__';

export type Args = Record<string, unknown>;

export const withArgs =
  (run: (args: Args) => Promise<ToolResult>): Tool['execute'] =>
  (args) =>
    run((args ?? {}) as Args);
export const text = (args: Args, key: string): string =>
  typeof args[key] === 'string' ? (args[key] as string) : '';
export const error = (message: string): ToolResult => ({ content: `Error: ${message}` });

// The view finds the canvas of a call by this id (webview-ui canvas_state.ts).
export const about = (canvas: Canvas, done: string): ToolResult => ({
  content: `${done} Canvas ${canvas.id}: "${canvas.name}".`,
});

/** What a conversation may change. */
export interface OwnCanvases {
  sessionId: string;
  own: (id: string) => Promise<Canvas | null>;
  /** The answer when `own` finds nothing. */
  missing: (id: string) => Promise<ToolResult>;
}
