// What the user opens beside the chat with the + button. A new one is an entry
// of the list App makes, and the tabs it opens.

import type { ComponentType, ReactNode } from 'react';
import type { TerminalSummary } from './bridge.js';

export interface PanelTool {
  id: string;
  name: string;
  Icon: ComponentType<{ size?: number }>;
  /** Why it cannot be opened now: shown in its place, greyed. */
  why?: string;
  open: () => void;
}

/** A tab of one of them. */
export interface ToolTab {
  id: string;
  name: string;
  title?: string;
  Icon: ComponentType<{ size?: number }>;
  closeLabel: string;
  onClose: () => void;
  render: (hidden: boolean) => ReactNode;
}

/** The one the user has just asked for, which was not there before. */
export const newTerminal = (before: readonly TerminalSummary[], now: readonly TerminalSummary[]): string | undefined =>
  now.find((t) => !before.some((b) => b.id === t.id))?.id;
