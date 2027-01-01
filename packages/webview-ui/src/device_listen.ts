// One turn of the browser's own speech recognition. What browsers do differently is here:
// see the comments. No React, and the recognizer is passed in, so that it can be tested.

import { IDLE_WINDOW_MS } from './voice_utils.js';

/** The part of `SpeechRecognition` used here (TypeScript's DOM types do not have it). */
export interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type Heard = {
  text: string;
  /** Somebody spoke, even if no text came out. */
  heard: boolean;
  /** Why it cannot be used: the browser's code, or `no-start`, `ends`. */
  failed?: string;
};

/** `apple`: Safari, and every browser on an iPhone. */
export type Platform = 'apple' | 'android' | 'other';

/** It may be waiting for the user to allow the microphone. */
const START_MS = 12_000;
/** Apple does not always mark a phrase as final: this long without a new word ends it. */
const SETTLED_MS = 3000;
const STOP_MS = 3000;
const AGAIN_MS = 150;
/** Sessions in a row that close at once: it is refused without an error. */
const MAX_SHORT = 3;
const SHORT_MS = 1000;

export function devicePlatform(): Platform {
  if (/Android/.test(navigator.userAgent)) return 'android';
  return navigator.vendor.startsWith('Apple') ? 'apple' : 'other';
}

export function newRecognizer(): Recognizer {
  const w = window as any;
  return new (w.SpeechRecognition ?? w.webkitSpeechRecognition)();
}

export function listenOnDevice(opts: {
  create: () => Recognizer;
  platform: Platform;
  lang: string;
  /** Conversation: the first phrase ends the turn, and so do 10 s of silence. */
  handsFree: boolean;
  onEnd: (result: Heard) => void;
}): { stop: () => void; cancel: () => void } {
  const { platform, handsFree } = opts;
  // On an iPhone a session that is cut leaves the next ones deaf (WebKit bug 321436), so
  // each is let end by itself, and dictation too is one phrase for each tap.
  const onePhrase = handsFree || platform === 'apple';
  const began = Date.now();
  const kept: string[] = [];
  let piece = '';
  let heard = false;
  let stopping = false;
  let over = false;
  let short = 0;
  let rec: Recognizer | null = null;
  const timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
  const after = (name: string, ms: number, run: () => void) => {
    clearTimeout(timers[name]);
    timers[name] = setTimeout(run, ms);
  };

  const close = () => {
    over = true;
    for (const t of Object.values(timers)) clearTimeout(t);
    if (rec) rec.onstart = rec.onspeechstart = rec.onresult = rec.onerror = rec.onend = null;
  };
  const finish = (failed?: string) => {
    if (over) return;
    close();
    const text = [...kept, piece].join(' ').replace(/\s+/g, ' ').trim();
    opts.onEnd({ text, heard: heard || !!text, ...(failed ? { failed } : {}) });
  };
  const abort = () => {
    try {
      rec?.abort();
    } catch {
      /* not started */
    }
  };
  const stop = () => {
    if (over || stopping) return;
    stopping = true;
    after('stop', STOP_MS, () => {
      finish();
      abort();
    });
    try {
      rec?.stop();
    } catch {
      finish();
    }
  };

  const open = () => {
    const opened = Date.now();
    let failed: string | undefined;
    const r = (rec = opts.create());
    r.lang = opts.lang;
    // Chrome on Android repeats phrases in a continuous session.
    r.continuous = !onePhrase && platform === 'other';
    r.interimResults = platform === 'apple';
    after('start', START_MS, () => {
      finish('no-start');
      abort();
    });
    r.onstart = () => clearTimeout(timers.start);
    r.onspeechstart = () => {
      heard = true;
    };
    r.onresult = (e) => {
      const said = Array.from(e.results, (alternatives) => alternatives[0]?.transcript ?? '').filter((s) => s.trim());
      piece = (r.continuous ? said.join(' ') : said.at(-1)) ?? '';
      if (piece) heard = true;
      if (piece && platform === 'apple') after('settled', SETTLED_MS, stop);
    };
    r.onerror = (e) => {
      if (e.error !== 'no-speech' && e.error !== 'aborted') failed = e.error;
    };
    r.onend = () => {
      clearTimeout(timers.start);
      clearTimeout(timers.settled);
      if (piece) kept.push(piece);
      piece = '';
      if (stopping) return finish();
      if (failed) return finish(failed);
      short = !heard && Date.now() - opened < SHORT_MS ? short + 1 : 0;
      if (short >= MAX_SHORT) return finish('ends');
      if (onePhrase && short === 0 && (kept.length > 0 || !handsFree || Date.now() - began >= IDLE_WINDOW_MS)) return finish();
      after('again', AGAIN_MS, open);
    };
    try {
      r.start();
    } catch (err) {
      // Later, as any other failure: the caller does not have our answer yet.
      const reason = err instanceof Error ? err.name : String(err);
      after('start', 0, () => finish(reason));
    }
  };

  if (handsFree) {
    const idle = () => {
      if (!heard) stop();
    };
    after('idle', IDLE_WINDOW_MS, idle);
  }
  open();
  return {
    stop,
    cancel: () => {
      if (over) return;
      close();
      abort();
    },
  };
}
