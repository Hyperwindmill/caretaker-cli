// Looks for words in what was said in the conversations: the user's messages and
// the agents' answers. Not in the tools' results, which are most of every file
// and would match everything.

import { readFile } from 'node:fs/promises';
import type { ChatMatch } from 'webview-ui/bridge';
import type { MessageRecord } from './types.js';
import { listForAgent, sessionFile } from './store.js';

/** The newest conversations with a match; the rest are not read. */
export const MAX_MATCHES = 100;
const BEFORE = 30;
const AFTER = 90;

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function searchWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** The first of `words` in `text` and what is around it, in the text's own letters.
 *  Null when one of them is not there. */
export function excerpt(text: string, words: string[]): Pick<ChatMatch, 'before' | 'hit' | 'after'> | null {
  const folded = fold(text);
  if (!words.length || !words.every((w) => folded.includes(w))) return null;
  const found = words.map((w) => [folded.indexOf(w), w.length] as const).sort((a, b) => a[0] - b[0])[0]!;
  // Folding changes the length (é is two characters, then one): walk to the place.
  let at = 0;
  let start = -1;
  let end = 0;
  for (const char of text) {
    const letters = fold(char).length;
    // An accent of its own stays with the letter before it.
    if (letters > 0) {
      if (start < 0 && at >= found[0]) start = end;
      if (at >= found[0] + found[1]) break;
    }
    at += letters;
    end += char.length;
  }
  // Without the commonest marks of Markdown, and half an emoji where the cut falls.
  const flat = (s: string) => s.replace(/\p{Cs}|\*\*|`/gu, '').replace(/\s+/g, ' ');
  const from = Math.max(0, start - BEFORE);
  return {
    before: (from > 0 ? '…' : '') + flat(text.slice(from, start)).trimStart(),
    hit: text.slice(start, end),
    after: flat(text.slice(end, end + AFTER)).trimEnd() + (end + AFTER < text.length ? '…' : ''),
  };
}

/** The last message of a session file with every word in it. */
export function matchInSession(raw: string, words: string[]): Omit<ChatMatch, 'agentId' | 'id'> | null {
  const lines = raw.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    // The role comes before the content in every record: a tool's result, which
    // may be megabytes, is not even parsed.
    if (!line || line.slice(0, 200).includes('"role":"tool"')) continue;
    let record: MessageRecord;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record?.type !== 'message' || (record.role !== 'user' && record.role !== 'assistant') || record.wake) continue;
    const found = typeof record.content === 'string' ? excerpt(record.content, words) : null;
    if (found) return { ...found, at: record.createdAt };
  }
  return null;
}

/** One match for each conversation, newest first. */
export async function searchMessages(
  agentIds: string[],
  query: string,
  signal?: AbortSignal,
): Promise<{ matches: ChatMatch[]; more: boolean }> {
  const words = searchWords(query);
  const matches: ChatMatch[] = [];
  if (words.length === 0) return { matches, more: false };
  const lists = await Promise.all(agentIds.map(async (agentId) => (await listForAgent(agentId, { withArchived: true })).map((s) => ({ ...s, agentId }))));
  const sessions = lists.flat().sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  for (const { agentId, meta } of sessions) {
    if (signal?.aborted) break;
    // Deleted since the list was made.
    const raw = await readFile(sessionFile(agentId, meta.id), 'utf8').catch(() => '');
    const match = matchInSession(raw, words);
    if (!match) continue;
    if (matches.length === MAX_MATCHES) return { matches, more: true };
    matches.push({ agentId, id: meta.id, ...match });
  }
  return { matches, more: false };
}
