// Pure rules of the canvases in the view. No React.

import type { CanvasSummary } from './bridge.js';
import type { ChatItem } from './chat_state.js';

export type CanvasAction = 'create' | 'update' | 'open' | 'rename';

/** The tool as each kind of agent names it: `mcp__canvas__canvas_create`,
 *  `mcp__caretaker-canvas__canvas_create`, or an agent's own way. */
const TOOL = /(?:^|[^A-Za-z0-9])canvas_(create|update|open|rename)\b/;

export interface CanvasCall {
  action: CanvasAction;
  /** null while the call runs. */
  id: string | null;
  /** The name at that time. */
  name: string;
}

/** What a tool call did to a canvas, or null: another tool, or a refused call. */
export function canvasCall(item: Extract<ChatItem, { kind: 'tool' }>): CanvasCall | null {
  const action = TOOL.exec(item.name)?.[1] as CanvasAction | undefined;
  if (!action) return null;
  if (item.result === null) {
    const name = (item.args as { name?: unknown } | null)?.name;
    return { action, id: null, name: typeof name === 'string' ? name : '' };
  }
  const about = /Canvas (c-[0-9a-f]{12}): "(.*)"\./.exec(item.result);
  return about ? { action, id: about[1]!, name: about[2]! } : null;
}

/** Whether the model is writing a canvas, by the name of the call it began. */
export const writesCanvas = (tool: string): boolean => /canvas_(create|update)$/.test(tool);

/** The tab on screen: the chosen one, or the last when that is gone. */
export function activeTab(tabs: readonly CanvasSummary[], chosen: string | null): CanvasSummary | undefined {
  return tabs.find((c) => c.id === chosen) ?? tabs[tabs.length - 1];
}

/** Where the panel's button leads when it is not on screen. */
export function canvasToShow(canvases: readonly CanvasSummary[]): CanvasSummary | undefined {
  const open = canvases.filter((c) => c.open);
  if (open.length > 0) return open[open.length - 1];
  return [...canvases].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/** Width of the panel in percent of the chat area, leaving room for both. */
export function clampWidth(percent: number, area: number, minimum = 320): number {
  const least = Math.min(50, (minimum / Math.max(area, 1)) * 100);
  return Math.round(Math.min(100 - least, Math.max(least, percent)) * 10) / 10;
}

/** A link of a canvas the browser may open: nothing that runs or stays here. */
export function linkToOpen(message: unknown): string | null {
  const m = message as { caretaker?: unknown; type?: unknown; href?: unknown } | null;
  if (typeof m !== 'object' || m === null || m.caretaker !== 1 || m.type !== 'link' || typeof m.href !== 'string') return null;
  return /^(https?|mailto):/i.test(m.href) ? m.href : null;
}

/** Where the page is scrolled to, when that is what it says. */
export function scrollOf(message: unknown): number | null {
  const m = message as { caretaker?: unknown; type?: unknown; y?: unknown } | null;
  return typeof m === 'object' && m?.caretaker === 1 && m.type === 'scroll' && typeof m.y === 'number' ? m.y : null;
}
