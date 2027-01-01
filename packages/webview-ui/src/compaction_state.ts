// What the view says of the compaction of conversations. Pure, no React.

import type { AgentConfig, CaretakerConfig, CompactionSetting, SlashEntry } from 'caretaker-types';
import type { ContextUsage } from './bridge.js';

export const DEFAULT_COMPACTION = { mode: 'percent', value: 40 } as const;
/** What the form starts from when a mode is picked. */
export const DEFAULT_TOKENS = 100_000;

/** The modes and their limits, in the unit the user types (`K` = thousands). */
const LIMITS = { percent: { min: 10, max: 90 }, tokens: { min: 8, max: 10_000 } };
export const limitsOf = (mode: 'percent' | 'tokens') => LIMITS[mode];

/** The number typed by the user as a setting, or null when it makes no sense. */
export function settingFrom(mode: 'percent' | 'tokens', typed: string): CompactionSetting | null {
  const n = Math.round(Number(typed));
  const { min, max } = LIMITS[mode];
  if (!typed.trim() || !(n >= min && n <= max)) return null;
  return { mode, value: mode === 'tokens' ? n * 1_000 : n };
}

export const typedFrom = (setting: CompactionSetting): string =>
  setting.mode === 'off' ? '' : String(setting.mode === 'tokens' ? Math.round(setting.value / 1_000) : setting.value);

/** A percentage of a window nobody knows: the agent is never compacted. */
export const isDead = (setting: CompactionSetting, window: number | null | undefined): boolean =>
  setting.mode === 'percent' && window === null;

/** The agents that follow the general setting and get nothing from it. */
export const deadAgents = (
  config: Pick<CaretakerConfig, 'compaction'>,
  agents: AgentConfig[],
  windows: Record<string, number | null>,
): AgentConfig[] => agents.filter((a) => !a.compaction && isDead(config.compaction ?? DEFAULT_COMPACTION, windows[a.id]));

export interface Meter {
  /** How much of the bar is full, 0-100; null: no bar. */
  fill: number | null;
  /** Where on the bar the compaction happens, 0-100. */
  tick: number | null;
  tone: '' | 'warning' | 'danger';
  dead: boolean;
}

export function meterOf({ lastTokens, contextWindow, compaction }: ContextUsage): Meter {
  const at = compaction?.at ?? null;
  // Without the window the bar fills up to the compaction.
  const full = contextWindow ?? at;
  const share = (n: number) => Math.min(100, (n / full!) * 100);
  const nothingComes = at === null && compaction?.mode !== 'agent';
  const near = at !== null ? lastTokens / at : contextWindow ? lastTokens / contextWindow : 0;
  return {
    fill: full ? share(lastTokens) : null,
    tick: at !== null && contextWindow ? share(at) : null,
    tone: near < 0.9 ? '' : nothingComes ? 'danger' : 'warning',
    dead: compaction?.mode === 'percent' && at === null,
  };
}

const NAME = 'compact';

/** The text after `/compact`, or null when that is not what was typed. */
export function compactCommand(text: string): string | null {
  const match = /^\/compact(?:\s+([\s\S]*))?$/.exec(text.trim());
  return match ? (match[1] ?? '').trim() : null;
}

/** `/compact` in the menu, where caretaker does it. A plugin's own one wins. */
export function withCompact(
  entries: SlashEntry[] | undefined,
  usage: ContextUsage | null,
  texts: { description: string; argumentHint: string },
): { entries: SlashEntry[] | undefined; ours: boolean } {
  const ours = !!usage?.compaction?.now && !entries?.some((e) => e.name === NAME);
  return {
    entries: ours ? [{ kind: 'command', name: NAME, source: 'caretaker', ...texts }, ...(entries ?? [])] : entries,
    ours,
  };
}
