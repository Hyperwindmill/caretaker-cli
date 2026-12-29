// The `/` menu of the message box. Pure: the component is in Composer.tsx.

import type { SlashEntry } from 'caretaker-types';

/** What is being searched while the box holds only `/` and the start of a name;
 *  null otherwise (once a space follows the name, the arguments are being typed). */
export function slashQuery(value: string): string | null {
  return /^\/(\S*)$/.exec(value)?.[1] ?? null;
}

/** Names that start with the query, then names that contain it. (Same rule as
 *  the CLI's `commands/slash.ts`, for the TUI.) */
export function filterSlashEntries(entries: SlashEntry[], query: string): SlashEntry[] {
  const q = query.toLowerCase();
  const at = (e: SlashEntry) => e.name.toLowerCase().indexOf(q);
  return [...entries.filter((e) => at(e) === 0), ...entries.filter((e) => at(e) > 0)];
}
