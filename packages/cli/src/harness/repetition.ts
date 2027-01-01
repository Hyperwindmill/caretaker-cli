// The brake on a model that goes round in circles: small and quantized ones, or
// any on a very high reasoning level, can write the same lines until the output
// limit, which may be hundreds of thousands of tokens away.
//
// What counts is not that something is repeated (tables, code and logs are full
// of repetitions) but that nothing else is: a place in the text is "old" when
// the SPAN characters that end there were already written SEEN times, and the
// model is stopped when the last stretch is old almost everywhere. So the loop
// may be of any length, and in any order, and a row with a name or a number of
// its own is enough to tell a table from a loop.

import { CodedError } from '../lib/coded.js';

/** The run was stopped because the model was in a loop. */
export class ModelLoop extends CodedError {}

const SPAN = 40;
const SEEN = 3;
const OLD_SHARE = 0.98;
const BASE = 0x01000193;
/** BASE to the power of SPAN: the weight of the character that leaves. */
const LEAVING = Array.from({ length: SPAN }).reduce<number>((n) => Math.imul(n, BASE), 1);

/** How much of nothing new it takes, in characters: about 2000 tokens. */
export const LOOP_CHARS = 8_000;
/** What to cut from the end of a text in a loop: a few rounds of it are left. */
export const LOOP_TAIL = LOOP_CHARS * OLD_SHARE;
/** In the arguments of a call, where a file full of zeros may be what was asked. */
export const LOOP_ARG_CHARS = 32_000;

/** Reads a text as it is written; `push` answers true once it is a loop. */
export class RepetitionDetector {
  private readonly counts = new Map<number, number>();
  /** The last SPAN characters. */
  private readonly span = new Uint16Array(SPAN);
  /** Which of the last places are old. */
  private readonly old: Uint8Array;
  private oldCount = 0;
  private length = 0;
  private hash = 0;

  constructor(readonly stretch = LOOP_CHARS) {
    this.old = new Uint8Array(stretch);
  }

  push(text: string): boolean {
    let loop = false;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      const slot = this.length % SPAN;
      this.hash = (Math.imul(this.hash, BASE) + code - Math.imul(this.span[slot], LEAVING)) | 0;
      this.span[slot] = code;
      const place = this.length % this.stretch;
      this.length++;
      let isOld = 0;
      if (this.length >= SPAN) {
        const seen = this.counts.get(this.hash) ?? 0;
        if (seen >= SEEN) isOld = 1;
        else this.counts.set(this.hash, seen + 1);
      }
      this.oldCount += isOld - this.old[place];
      this.old[place] = isOld;
      loop ||= this.oldCount >= this.stretch * OLD_SHARE;
    }
    return loop;
  }
}

/** The same call with the same result, this many times in a row, is a loop too.
 *  High, because waiting for something also looks like that. */
export const LOOP_CALLS = 20;

export class RepeatedCalls {
  private last = '';
  private count = 0;

  add(name: string, args: string, result: string): boolean {
    const key = JSON.stringify([name, args, result]);
    this.count = key === this.last ? this.count + 1 : 1;
    this.last = key;
    return this.count >= LOOP_CALLS;
  }
}
