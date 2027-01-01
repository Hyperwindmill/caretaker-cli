// The voices and the speech recognition of the browser or of the phone, in place of the
// configured engines. The choice belongs to the device (localStorage), not to the shared
// config: the desktop app, where neither exists, reads the same one.

import { useSyncExternalStore } from 'react';

export type DeviceVoice = Pick<SpeechSynthesisVoice, 'voiceURI' | 'name' | 'lang' | 'localService' | 'default'>;

export type DeviceChoice = {
  speak: boolean;
  listen: boolean;
  /** `voiceURI` of the chosen voice; '' = the best one for the language. */
  voice: string;
};

export type DeviceSpeech = DeviceChoice & {
  /** Empty where the browser has none. */
  voices: readonly DeviceVoice[];
  canListen: boolean;
};

// --- Language and voice ---------------------------------------------------

const code = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();
const tagOf = (tag: string) => tag.replace(/_/g, '-').toLowerCase();

/** The full tag recognizers and voices want: `it` → `it-IT`, `en` → the browser's own
 *  English, else `en-US`. Empty → the browser's language. */
export function deviceLanguage(lang: string | undefined, browser: readonly string[]): string {
  const wanted = lang?.trim().replace(/_/g, '-') || browser[0] || 'en-US';
  if (wanted.includes('-')) return wanted;
  const own = browser.find((b) => b.includes('-') && code(b) === wanted.toLowerCase());
  if (own) return own;
  try {
    const { language, region } = new Intl.Locale(wanted).maximize();
    return region ? `${language}-${region}` : wanted;
  } catch {
    return wanted;
  }
}

/** Apple's small synthetic voices, which come first in its list. */
const POOR = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b|espeak/i;
const GOOD = /premium|enhanced|natural|neural|siri|google|ottimizzata/i;

/** The voices of a language, the best first. Android writes `it_IT`, Apple lists some twice. */
export function voicesFor<V extends DeviceVoice>(voices: readonly V[], lang: string): V[] {
  const score = (v: V) =>
    (POOR.test(v.name) ? -8 : 0) +
    (tagOf(v.lang) === tagOf(lang) ? 4 : 0) +
    (GOOD.test(`${v.name} ${v.voiceURI}`) ? 2 : 0) +
    (v.default ? 1 : 0);
  return voices
    .filter((v, i) => code(v.lang) === code(lang) && voices.findIndex((o) => o.voiceURI === v.voiceURI) === i)
    .sort((a, b) => score(b) - score(a));
}

/** The chosen voice while the device has it, else the best for the language. */
export function pickVoice<V extends DeviceVoice>(voices: readonly V[], chosen: string, lang: string): V | undefined {
  return voices.find((v) => v.voiceURI === chosen) ?? voicesFor(voices, lang)[0];
}

// --- Reading aloud --------------------------------------------------------

/** Chrome's online voices fall silent after about 15 seconds of one utterance. */
const MAX_PIECE = 180;

/** Sentences, joined while they stay short and cut at a space when they do not. */
export function speechPieces(text: string, max = MAX_PIECE): string[] {
  const pieces: string[] = [];
  for (const line of text.split(/\n+/)) {
    let piece = '';
    for (const word of line.trim().split(/\s+/)) {
      const ended = /[.!?…:;]["'»”)]*$/.test(piece);
      if (piece && (piece.length + 1 + word.length > max || (ended && piece.length > max / 2))) {
        pieces.push(piece);
        piece = '';
      }
      piece = piece ? `${piece} ${word}` : word;
    }
    if (piece) pieces.push(piece);
  }
  return pieces;
}

/** Nothing was heard by then: the voice is not going to start. */
const START_MS = 8000;

export class DeviceSpeechFailed extends Error {
  /** `rest` is what was not read. */
  constructor(
    reason: string,
    readonly rest: string,
  ) {
    super(reason);
  }
}

function speakPiece(text: string, lang: string, voice: SpeechSynthesisVoice | undefined, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const synth = window.speechSynthesis;
    const said = new SpeechSynthesisUtterance(text);
    said.lang = voice?.lang.replace(/_/g, '-') || lang;
    if (voice) said.voice = voice;
    const since = Date.now();
    let started = false;
    let silent = 0;
    const settle = (error?: string) => {
      clearInterval(watch);
      signal.removeEventListener('abort', onAbort);
      said.onstart = said.onend = said.onerror = null;
      if (error) reject(new Error(error));
      else resolve();
    };
    const onAbort = () => {
      settle();
      synth.cancel();
    };
    // Some phones never say that an utterance ended, and an iPhone that refuses to speak
    // says nothing at all. It also keeps `said` alive, or it may be collected before its end.
    const watch = setInterval(() => {
      const waited = Date.now() - since;
      silent = !synth.speaking && !synth.pending ? silent + 1 : 0;
      if (started && silent >= 3) settle();
      else if (!started && waited > START_MS) fail('no-start');
      else if (waited > START_MS + text.length * 250) fail('no-end');
    }, 250);
    const fail = (reason: string) => {
      settle(reason);
      synth.cancel();
    };
    said.onstart = () => (started = true);
    said.onend = () => settle();
    said.onerror = (e) => settle(e.error || 'error');
    signal.addEventListener('abort', onAbort, { once: true });
    synth.speak(said);
  });
}

/** Resolves when the last word was said, or at once on abort. */
export async function speakOnDevice(text: string, lang: string, signal: AbortSignal): Promise<void> {
  const synth = window.speechSynthesis;
  const voice = pickVoice(synth.getVoices(), current().voice, lang);
  if (synth.speaking || synth.pending) {
    // What is stuck in the queue would hold this back. Chrome loses what is said right after.
    synth.cancel();
    await new Promise((r) => setTimeout(r, 100));
  }
  const pieces = speechPieces(text);
  for (let i = 0; i < pieces.length; i++) {
    if (signal.aborted) return;
    try {
      await speakPiece(pieces[i], lang, voice, signal);
    } catch (err) {
      throw new DeviceSpeechFailed(err instanceof Error ? err.message : String(err), pieces.slice(i).join('\n'));
    }
  }
}

/** An iPhone lets a page speak only after it did so once inside a tap: the first one on the
 *  page, whatever it is on, because a recognition opened right after speaking may hear
 *  nothing. Cancelled at once, since there the empty text may never end. Returns the undo. */
export function unlockSpeechAtFirstTap(): () => void {
  const unlock = () => {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) return;
    synth.speak(new SpeechSynthesisUtterance(''));
    synth.cancel();
  };
  document.addEventListener('click', unlock, { capture: true, once: true });
  return () => document.removeEventListener('click', unlock, { capture: true });
}

// --- What this device has, and what was chosen on it -----------------------

const KEY = 'caretaker.deviceSpeech';
const NONE: DeviceSpeech = { speak: false, listen: false, voice: '', voices: [], canListen: false };

/** In Electron both APIs exist and neither works: no voices, and no service to recognize. */
const inBrowser = () => typeof window !== 'undefined' && !navigator.userAgent.includes('Electron/');

function saved(): DeviceChoice {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { speak: v.speak === true, listen: v.listen === true, voice: typeof v.voice === 'string' ? v.voice : '' };
  } catch {
    return { speak: false, listen: false, voice: '' };
  }
}

let snapshot: DeviceSpeech | null = null;
const listeners = new Set<() => void>();

function current(): DeviceSpeech {
  if (snapshot) return snapshot;
  if (!inBrowser()) return NONE;
  const w = window as any;
  snapshot = {
    ...saved(),
    voices: window.speechSynthesis?.getVoices() ?? [],
    canListen: window.isSecureContext && !!(w.SpeechRecognition ?? w.webkitSpeechRecognition),
  };
  // The list comes later, and not every browser says when.
  window.speechSynthesis?.addEventListener?.('voiceschanged', readVoices);
  for (const ms of [300, 1500, 5000]) setTimeout(readVoices, ms);
  return snapshot;
}

function update(patch: Partial<DeviceSpeech>): void {
  snapshot = { ...current(), ...patch };
  for (const tell of listeners) tell();
}

function readVoices(): void {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  if (voices.length !== current().voices.length) update({ voices });
}

export function chooseDeviceSpeech(patch: Partial<DeviceChoice>): void {
  update(patch);
  const { speak, listen, voice } = current();
  try {
    localStorage.setItem(KEY, JSON.stringify({ speak, listen, voice }));
  } catch {
    /* kept for this page only */
  }
}

export function useDeviceSpeech(): DeviceSpeech {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    current,
    () => NONE,
  );
}
