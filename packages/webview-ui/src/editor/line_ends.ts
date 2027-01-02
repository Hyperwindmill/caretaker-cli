// What a file is written with, so that saving it changes only what the user did.

export interface LineEnds {
  eol: '\n' | '\r\n';
  /** More than one kind in the file: each stays where it is, the odd ones as characters. */
  mixed: boolean;
}

export function lineEnds(text: string): LineEnds {
  if (!text.includes('\r')) return { eol: '\n', mixed: false };
  const mixed = /\r(?!\n)|(^|[^\r])\n/.test(text);
  return { eol: mixed ? '\n' : '\r\n', mixed };
}

/** One step of indentation, from the lines that go in by one; two spaces when nothing says it. */
export function indentUnitOf(text: string): string {
  const votes = new Map<string, number>();
  let before = '';
  for (const line of text.slice(0, 50_000).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const now = /^[\t ]*/.exec(line)![0];
    const step = now.startsWith(before) ? now.slice(before.length) : '';
    // One space is the alignment of a comment.
    if (/^(\t| {2,8})$/.test(step)) votes.set(step, (votes.get(step) ?? 0) + 1);
    before = now;
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '  ';
}

/** The part that differs, so that the cursor stays where it was. */
export function changed(before: string, after: string): { from: number; to: number; insert: string } {
  const most = Math.min(before.length, after.length);
  let from = 0;
  while (from < most && before[from] === after[from]) from++;
  let end = 0;
  while (end < most - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}
