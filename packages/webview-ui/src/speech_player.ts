import { bufferSeconds, choosePath, nextStart, parsePcmType, pcm16Chunk } from './voice_stream.js';
import { devicePlatform } from './device_listen.js';
import i18n from './i18n/index.js';

/** An iPhone starts a sound outside a tap only on a context that a tap has already started,
 *  so there one is kept and used for every reply. Null elsewhere. */
let unlocked: AudioContext | null = null;

/** To be called inside the tap that starts a conversation. */
export function unlockPlayback(): void {
  if (devicePlatform() !== 'apple') return;
  // The built-in voice's rate; what comes at another one is resampled.
  unlocked ??= new AudioContext({ sampleRate: 24000 });
  const ctx = unlocked;
  void ctx
    .resume()
    .then(() => ctx.suspend())
    .catch(() => {});
}

/** Play a `/api/voice/speak` response as it arrives. Resolves after the last
 *  sample has played; rejects on a decode/playback error; on abort stops the
 *  audio immediately and resolves. A fully buffered body is just one big chunk. */
export async function playSpeech(
  res: Response,
  signal: AbortSignal,
  opts: { bufferMs?: number } = {},
): Promise<void> {
  if (signal.aborted) return;
  const buffer = bufferSeconds(opts.bufferMs);
  const contentType = res.headers.get('content-type');
  const path = choosePath(contentType, (t) => typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(t));
  if (path === 'pcm' && res.body) return playPcm(res, signal, parsePcmType(contentType)!, buffer);
  if (unlocked) return playDecoded(res, signal, unlocked);
  if (path === 'mse' && res.body) return playMse(res, signal, buffer);
  return playBuffered(res, signal);
}

async function playPcm(
  res: Response,
  signal: AbortSignal,
  fmt: { rate: number; channels: number },
  buffer: number,
): Promise<void> {
  // At the stream's own rate: chunks play back to back with no per-chunk resampling
  // (a 24 kHz chunk on a 48 kHz context is resampled on its own, which can click at
  // every chunk boundary); the context resamples once, at the output.
  const ctx = unlocked ?? new AudioContext({ sampleRate: fmt.rate });
  const reader = res.body!.getReader();
  const sources: AudioBufferSourceNode[] = [];
  const onAbort = () => {
    void reader.cancel().catch(() => {});
    for (const s of sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* never started */
      }
    }
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await ctx.resume();
    let carry: Uint8Array | null = null;
    let rest = new Float32Array(0); // samples short of a whole frame (multi-channel only)
    let cursor = 0;
    let last: AudioBufferSourceNode | null = null;
    let chunks = 0;
    let dry = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return;
      if (done) break;
      const out = pcm16Chunk(value, carry);
      carry = out.carry;
      let samples = out.samples;
      if (rest.length) {
        const joined = new Float32Array(rest.length + samples.length);
        joined.set(rest, 0);
        joined.set(samples, rest.length);
        samples = joined;
      }
      const frames = Math.floor(samples.length / fmt.channels);
      rest = samples.slice(frames * fmt.channels);
      if (frames === 0) continue;
      const buf = ctx.createBuffer(fmt.channels, frames, fmt.rate);
      for (let c = 0; c < fmt.channels; c++) {
        const ch = buf.getChannelData(c);
        for (let i = 0; i < frames; i++) ch[i] = samples[i * fmt.channels + c];
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const now = ctx.currentTime;
      const at = nextStart(now, cursor, buffer);
      // Diagnostics for stutter reports: a chunk that arrives after the queued audio
      // ran out means playback paused (and re-buffered) here.
      if (chunks > 0 && at !== cursor) {
        dry++;
        console.warn(
          `[voice] playback ran dry before chunk ${chunks}: ${Math.round((now - cursor) * 1000)} ms late, re-buffering ${Math.round(buffer * 1000)} ms`,
        );
      }
      chunks++;
      src.start(at);
      cursor = at + buf.duration;
      sources.push(src);
      last = src;
    }
    if (!last) return;
    if (dry > 0) console.warn(`[voice] ${dry} of ${chunks} chunks arrived after the audio ran dry`);
    // Wait for the scheduled end, not the last source's `onended`: the stream
    // may close after that source already finished, and the event would never
    // fire again.
    // currentTime is when a sample is rendered, not when it is heard: add the output
    // latency (tens to hundreds of ms on PulseAudio/PipeWire or Bluetooth), or closing
    // the context cuts the tail and the mic reopens over it.
    const latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const remainingMs = Math.max(0, (cursor - ctx.currentTime + latency) * 1000);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, remainingMs);
      signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
    });
  } finally {
    signal.removeEventListener('abort', onAbort);
    void (ctx === unlocked ? ctx.suspend() : ctx.close()).catch(() => {});
  }
}

async function playDecoded(res: Response, signal: AbortSignal, ctx: AudioContext): Promise<void> {
  const audio = await ctx.decodeAudioData(await res.arrayBuffer()).catch(() => {
    throw new Error(i18n.t('voice.error.decode'));
  });
  if (signal.aborted) return;
  await ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.connect(ctx.destination);
  try {
    await new Promise<void>((resolve) => {
      src.onended = () => resolve();
      signal.addEventListener('abort', () => resolve(), { once: true });
      if (signal.aborted) resolve();
      else src.start();
    });
  } finally {
    src.disconnect();
    void ctx.suspend().catch(() => {});
  }
}

async function playMse(res: Response, signal: AbortSignal, buffer: number): Promise<void> {
  const ms = new MediaSource();
  const url = URL.createObjectURL(ms);
  const audio = new Audio(url);
  const reader = res.body!.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => {});
    audio.pause();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await new Promise<void>((resolve) => ms.addEventListener('sourceopen', () => resolve(), { once: true }));
    const sb = ms.addSourceBuffer('audio/mpeg');
    const append = (data: Uint8Array<ArrayBuffer>) =>
      new Promise<void>((resolve, reject) => {
        sb.addEventListener('updateend', () => resolve(), { once: true });
        sb.addEventListener('error', () => reject(new Error(i18n.t('voice.error.decode'))), { once: true });
        sb.appendBuffer(data);
      });
    let failPlayback!: (e: unknown) => void;
    const ended = new Promise<void>((resolve, reject) => {
      failPlayback = reject;
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error(i18n.t('voice.error.play')));
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    ended.catch(() => {}); // observed below; avoids an unhandled rejection while appending
    let started = false;
    const start = () => {
      started = true;
      // Not awaited: play() settles only once enough audio is buffered, which may
      // need later chunks — awaiting it here would stop appending them.
      audio.play().catch((e) => !signal.aborted && failPlayback(e));
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return;
      if (done) break;
      await append(value as Uint8Array<ArrayBuffer>);
      if (signal.aborted) return;
      if (!started && bufferedEnd(sb) >= buffer) start();
    }
    if (!started && bufferedEnd(sb) > 0) start();
    if (!started) return;
    if (ms.readyState === 'open') ms.endOfStream();
    await ended;
  } finally {
    signal.removeEventListener('abort', onAbort);
    audio.pause();
    audio.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function playBuffered(res: Response, signal: AbortSignal): Promise<void> {
  const blob = await res.blob();
  if (signal.aborted) return;
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  const onAbort = () => audio.pause();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const ended = new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error(i18n.t('voice.error.play')));
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    await audio.play();
    await ended;
  } finally {
    signal.removeEventListener('abort', onAbort);
    audio.pause();
    audio.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/** Seconds of audio appended so far (the end of the last buffered range). */
function bufferedEnd(sb: SourceBuffer): number {
  return sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) : 0;
}
