// Pure logic for the update banner. The shapes mirror packages/cli/src/cli/web/update_routes.ts
// (webview-ui does not import cli internals) — keep them in sync.

import i18n from './i18n/index.js';

export interface UpdateStatus {
  current: string;
  latest?: string;
  url?: string;
  appOutdated: boolean;
  cliVersion?: string;
  cliOutdated: boolean;
  /** npm or pnpm command, matching whatever installed the CLI on PATH. */
  cliCommand?: string;
  dismissedVersion?: string;
}

export interface CliUpdateResult {
  ok: boolean;
  output: string;
  cliVersion?: string;
  cliOutdated: boolean;
  cliCommand?: string;
}

const NPM_UPDATE_COMMAND = 'npm i -g @hyperwindmill/caretaker-cli@latest';

export function cliCommandFor(s: UpdateStatus): string {
  return s.cliCommand ?? NPM_UPDATE_COMMAND;
}

export function shouldShowBanner(s: UpdateStatus | null): boolean {
  return !!s?.latest && (s.appOutdated || s.cliOutdated) && s.dismissedVersion !== s.latest;
}

export function cliUpdateMessage(r: CliUpdateResult): { kind: 'done' | 'failed' | 'stale'; text: string } {
  if (!r.ok) return { kind: 'failed', text: i18n.t('update.failed') };
  if (r.cliOutdated) {
    return {
      kind: 'stale',
      text: i18n.t('update.stale', { version: r.cliVersion ?? i18n.t('update.unknownVersion') }),
    };
  }
  return { kind: 'done', text: i18n.t('update.done') };
}

/** Visible while there is something to update, and after a CLI update ran —
 *  so its result ("restart open sessions") is shown even when that update
 *  left nothing behind any more. */
export function bannerVisible(s: UpdateStatus | null, r: CliUpdateResult | null): boolean {
  return !!s && (shouldShowBanner(s) || r !== null);
}

export function bannerHeadline(s: UpdateStatus): string {
  if (s.appOutdated) return i18n.t('update.appAvailable', { latest: s.latest, current: s.current });
  return i18n.t('update.cliAvailable', { version: s.cliVersion, latest: s.latest });
}
