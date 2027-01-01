import { refusalOf } from './server_text.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceClientConfig } from './bridge.js';
import {
  nextPhase,
  toBcp47,
  stripMarkdownForSpeech,
  takeFinalizedBubbles,
  END_OF_TURN_MS,
  IDLE_WINDOW_MS,
  POST_PLAYBACK_MS,
  type SpokenItem,
  type VoiceMode,
  type VoicePhase,
} from './voice_utils.js';
import { toWav16k } from './pcm_wav.js';
import { playSpeech, unlockPlayback } from './speech_player.js';
import { deviceLanguage, DeviceSpeechFailed, speakOnDevice, unlockSpeechAtFirstTap, useDeviceSpeech } from './device_speech.js';
import { devicePlatform, listenOnDevice, newRecognizer, type Heard } from './device_listen.js';
import i18n from './i18n/index.js';

export type UseVoiceResult = {
  available: boolean;
  /** Something can read the answers aloud, so conversation is offered. */
  canSpeak: boolean;
  /** What the device's recognition has understood so far, while it listens. */
  hearing: string;
  /** Who listens or speaks now: this device, or what caretaker is set to use. Null where the
   *  browser has nothing of its own, so there is nothing to tell apart. */
  engine: 'device' | 'caretaker' | null;
  phase: VoicePhase;
  mode: VoiceMode;
  setMode: (mode: VoiceMode) => void;
  toggle: () => void;
  error: string | null;
};

/** Whether audio can be recorded for the configured transcription engine. The browser's own
 *  recognition and voices are another way, chosen on the device (device_speech.ts) and
 *  never available in Electron. */
function canCapture(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

/** An iPhone before iOS 18.4 records only the second one. */
const RECORDED_AS = ['audio/webm;codecs=opus', 'audio/mp4'];

/** When the browser's recognition may be tried again. `Infinity`: it refused to work, which
 *  a new page may change. A session that heard nothing counts for two minutes only: on an
 *  iPhone it may have been deaf, and that passes by itself. */
let recognitionRestsUntil = 0;
const DEAF_REST_MS = 120_000;
/** Less than this with nothing heard is a button pressed by mistake. */
const MIN_LISTEN_MS = 3000;

/** The context in which the end of a phrase is looked for. An iPhone may not start one made
 *  outside a tap, and then the end never comes: there it is made in the tap, and kept. */
let micContext: AudioContext | null = null;
function unlockMicContext(): void {
  if (devicePlatform() !== 'apple') return;
  micContext ??= new AudioContext();
  void micContext.resume().catch(() => {});
}

type VadInstance = { start: () => void; pause: () => void; destroy: () => void };

/** Load the VAD library from the served assets. Not bundled — see esbuild.config.mjs. */
let vadScriptPromise: Promise<any> | null = null;
function loadVadLibrary(): Promise<any> {
  if (vadScriptPromise) return vadScriptPromise;
  vadScriptPromise = new Promise((resolve, reject) => {
    const existing = (window as any).vad;
    if (existing) return resolve(existing);
    const script = document.createElement('script');
    script.src = '/vad/bundle.min.js';
    script.onload = () => {
      const lib = (window as any).vad;
      lib ? resolve(lib) : reject(new Error('VAD library loaded but window.vad is missing'));
    };
    script.onerror = () => reject(new Error('Could not load /vad/bundle.min.js'));
    document.head.appendChild(script);
  });
  return vadScriptPromise;
}

export function useVoice(opts: {
  voice: VoiceClientConfig | null;
  chatStatus: 'idle' | 'streaming' | 'error';
  pendingConfirmCount: number;
  items: readonly SpokenItem[];
  onTranscript: (text: string, mode: VoiceMode) => void;
}): UseVoiceResult {
  const { voice, chatStatus, pendingConfirmCount, items, onTranscript } = opts;

  const device = useDeviceSpeech();
  const deviceListens = device.listen && device.canListen;
  const deviceSpeaks = device.speak && device.voices.length > 0;
  const canRecord = !!voice?.configured && canCapture();
  const available = !!voice?.enabled && (canRecord || deviceListens);
  const canSpeak = !!voice?.canSpeak || deviceSpeaks;

  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [mode, setMode] = useState<VoiceMode>('dictate');
  const [error, setError] = useState<string | null>(null);
  const [hearing, setHearing] = useState('');
  const [engine, setEngine] = useState<'device' | 'caretaker'>('caretaker');

  // Latest-value refs so async callbacks never read stale state.
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const bufferMsRef = useRef(voice?.playbackBufferMs);
  bufferMsRef.current = voice?.playbackBufferMs;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const chatStatusRef = useRef(chatStatus);
  chatStatusRef.current = chatStatus;

  const deviceRef = useRef({ listens: deviceListens, speaks: deviceSpeaks, canRecord });
  deviceRef.current = { listens: deviceListens, speaks: deviceSpeaks, canRecord };
  const listeningRef = useRef<{ stop: () => void; cancel: () => void } | null>(null);
  /** The device's voice did not speak: the configured engine reads until the mic is pressed again. */
  const voiceFailedRef = useRef(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const vadRef = useRef<VadInstance | null>(null);
  /** Aborts the in-flight synthesis fetch and its playback. */
  const speechAbortRef = useRef<AbortController | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heardSpeechRef = useRef(false);
  /** Secondary guard only. The primary one is `turnComplete` — see the awaiting
   *  branch of `nextPhase`. This covers a surface that sends without ever
   *  flipping status to 'streaming'. */
  const sawStreamingRef = useRef(false);
  /** Next item index not yet considered for speech. Set at send time, so the
   *  previous turn's reply is unreachable by construction — the off-by-one
   *  invariant 3 was protecting, expressed once instead of via a baseline. */
  const cursorRef = useRef(0);
  /** Assistant texts finalized but not yet played. Drained by `speakReply`,
   *  one item per synthesis+playback cycle, chaining once `playSpeech` resolves. */
  const queueRef = useRef<string[]>([]);

  const apply = useCallback((event: Parameters<typeof nextPhase>[1]) => {
    setPhase((current) => nextPhase(current, event));
  }, []);

  const clearIdleTimer = () => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  };

  const teardownCapture = useCallback(() => {
    clearIdleTimer();
    listeningRef.current?.cancel();
    listeningRef.current = null;
    setHearing('');
    try {
      vadRef.current?.destroy();
    } catch {
      /* the library throws if already destroyed; nothing to do */
    }
    vadRef.current = null;
    void micContext?.suspend().catch(() => {});
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    chunksRef.current = [];
    heardSpeechRef.current = false;
  }, []);

  const stopPlayback = useCallback(() => {
    speechAbortRef.current?.abort();
    speechAbortRef.current = null;
  }, []);

  const fail = useCallback(
    (message: string) => {
      teardownCapture();
      stopPlayback();
      setError(message);
      apply({ kind: 'failed', mode: modeRef.current });
    },
    [apply, teardownCapture, stopPlayback],
  );

  /** Hand over what was said, by whichever engine, and move on. */
  const deliver = useCallback(
    (said: string) => {
      const trimmed = said.trim();
      const currentMode = modeRef.current;
      if (trimmed) {
        if (currentMode === 'conversation') {
          sawStreamingRef.current = false;
          // Set the cursor to the current list length. The user item that
          // lands at this index is skipped by the selector (non-assistant),
          // and any prior reply is unreachable — no baseline needed.
          cursorRef.current = itemsRef.current.length;
          queueRef.current = [];
        }
        onTranscriptRef.current(trimmed, currentMode);
      }
      apply({ kind: 'transcribed', mode: currentMode, empty: trimmed.length === 0 });
    },
    [apply],
  );

  /** Stop the recorder and hand the audio to the transcription proxy. */
  const finishRecording = useCallback(() => {
    if (listeningRef.current) return listeningRef.current.stop();
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    recorder.onstop = async () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType.split(';')[0] || 'audio/webm' });
      teardownCapture();
      try {
        const form = new FormData();
        if (voiceRef.current?.sttEngine === 'builtin') form.set('file', await toWav16k(blob), 'audio.wav');
        else form.set('file', blob, blob.type === 'audio/mp4' ? 'turn.mp4' : 'turn.webm');
        const res = await fetch('/api/voice/transcribe', { method: 'POST', body: form });
        if (!res.ok) return fail(await refusalOf(res));
        const { text } = (await res.json()) as { text?: string };
        deliver(text ?? '');
      } catch (err) {
        fail(i18n.t('voice.error.transcriptionFailed', { error: String(err) }));
      }
    };
    recorder.stop();
  }, [deliver, fail, teardownCapture]);

  /** Open the mic. In conversation mode the VAD decides when the turn is over; in
   *  dictation the user does, because dictating involves pauses. */
  const recordForServer = useCallback(async () => {
    setError(null);
    setEngine('caretaker');
    chunksRef.current = [];
    heardSpeechRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, { mimeType: RECORDED_AS.find((type) => MediaRecorder.isTypeSupported(type)) });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorderRef.current = recorder;
      recorder.start();

      if (modeRef.current === 'conversation') {
        const lib = await loadVadLibrary();
        await micContext?.resume();
        const vad = await lib.MicVAD.new({
          // The one being recorded: an iPhone mutes it when the microphone is opened twice.
          getStream: async () => stream,
          ...(micContext ? { audioContext: micContext } : {}),
          baseAssetPath: '/vad/',
          onnxWASMBasePath: '/vad/',
          // `redemptionMs`, not `redemptionFrames`: this version derives the frame
          // count itself (redemptionMs / msPerFrame), so passing frames was ignored
          // and the end-of-turn silently used the library default of 1400 ms.
          redemptionMs: END_OF_TURN_MS,
          onSpeechStart: () => {
            heardSpeechRef.current = true;
            clearIdleTimer();
          },
          onSpeechEnd: () => {
            if (phaseRef.current !== 'recording') return;
            apply({ kind: 'speechEnded', mode: 'conversation' });
            finishRecording();
          },
        });
        vadRef.current = vad;
        vad.start();

        // Nothing said at all within the idle window ends the loop.
        idleTimerRef.current = setTimeout(() => {
          if (heardSpeechRef.current) return;
          // It was silence, not a deaf recognition.
          if (recognitionRestsUntil !== Infinity) recognitionRestsUntil = 0;
          teardownCapture();
          apply({ kind: 'idleWindowElapsed', mode: 'conversation' });
        }, IDLE_WINDOW_MS);
      }
    } catch (err) {
      fail(i18n.t('voice.error.microphone', { error: String(err) }));
    }
  }, [apply, fail, finishRecording, teardownCapture]);

  /** Listen with the browser's recognition; the configured engine takes over if it cannot. */
  const listen = useCallback(() => {
    setError(null);
    setEngine('device');
    const handsFree = modeRef.current === 'conversation';
    const began = Date.now();
    const onEnd = ({ text, heard, failed }: Heard) => {
      listeningRef.current = null;
      setHearing('');
      if (failed) recognitionRestsUntil = Infinity;
      const silent = !text && !heard && (handsFree || Date.now() - began >= MIN_LISTEN_MS);
      const { canRecord } = deviceRef.current;
      if (silent && !failed && canRecord) recognitionRestsUntil = Date.now() + DEAF_REST_MS;
      if (text) {
        // Ignored when the user's own click already ended the recording.
        apply(handsFree ? { kind: 'speechEnded', mode: 'conversation' } : { kind: 'micClick', mode: 'dictate' });
        deliver(text);
        return;
      }
      if (failed && !canRecord) return fail(i18n.t('voice.error.recognition', { error: failed }));
      if (phaseRef.current === 'recording' && (failed || (handsFree && silent && canRecord))) {
        void recordForServer();
        setError(
          failed ? i18n.t('voice.error.recognitionReplaced', { error: failed }) : i18n.t('voice.error.recognitionDeaf'),
        );
        return;
      }
      if (handsFree) {
        if (silent) apply({ kind: 'idleWindowElapsed', mode: 'conversation' });
        // A noise. Recording goes on, and the phase does not change, so nothing else would listen.
        else listen();
        return;
      }
      if (canRecord && (failed || silent)) setError(i18n.t('voice.error.recognitionSilent'));
      apply({ kind: 'micClick', mode: 'dictate' });
      deliver('');
    };
    listeningRef.current = listenOnDevice({
      create: newRecognizer,
      platform: devicePlatform(),
      lang: deviceLanguage(voiceRef.current?.lang, navigator.languages),
      handsFree,
      onText: setHearing,
      onEnd,
    });
  }, [apply, deliver, fail, recordForServer]);

  const startRecording = useCallback(() => {
    if (listeningRef.current) return; // opened by the tap itself
    const { listens, canRecord } = deviceRef.current;
    if (listens && (!canRecord || Date.now() >= recognitionRestsUntil)) listen();
    else void recordForServer();
  }, [listen, recordForServer]);

  /** Synthesize and play the next queued bubble, then chain to the next one
   *  or reopen the mic. The chaining happens inside `audio.onended` rather than
   *  via a `speaking → speaking` phase transition, because the phase effect only
   *  fires on a phase *change* — re-entering `speaking` would not re-trigger it.
   *  An empty queue on entry emits `playbackEnded` immediately, as the old code
   *  did when there was nothing new to say. */
  const speakReply = useCallback(async () => {
    const text = queueRef.current.shift();
    if (!text) {
      // Nothing to say — the turn produced no new text, or the queue already
      // drained. Report playback ended so the phase machine can advance.
      apply({
        kind: 'playbackEnded',
        mode: 'conversation',
        turnComplete: chatStatusRef.current === 'idle',
      });
      return;
    }
    const ac = new AbortController();
    speechAbortRef.current = ac;
    try {
      let toSay = stripMarkdownForSpeech(text);
      if (deviceRef.current.speaks && !voiceFailedRef.current) {
        setEngine('device');
        try {
          await speakOnDevice(toSay, deviceLanguage(voiceRef.current?.lang, navigator.languages), ac.signal);
          toSay = '';
        } catch (err) {
          if (ac.signal.aborted) return;
          if (!(err instanceof DeviceSpeechFailed)) throw err;
          if (!voiceRef.current?.canSpeak) return fail(i18n.t('voice.error.synthesisFailed', { error: err.message }));
          voiceFailedRef.current = true;
          toSay = err.rest;
          setError(i18n.t('voice.error.deviceVoiceReplaced', { error: err.message }));
        }
      }
      if (toSay) {
        setEngine('caretaker');
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: toSay }),
          signal: ac.signal,
        });
        if (!res.ok) return fail(await refusalOf(res));
        // Resolves after the last sample has played (or immediately on abort).
        await playSpeech(res, ac.signal, { bufferMs: bufferMsRef.current });
      }
      if (ac.signal.aborted) return;
      speechAbortRef.current = null;
      // Chain the next queued bubble or, when the queue is empty, emit
      // playbackEnded. INVARIANT 1: the mic reopens only here, and only when
      // the harness turn is also over — a queue drained mid-turn returns to
      // awaiting, not recording.
      setTimeout(() => {
        if (queueRef.current.length > 0) {
          void speakReply();
        } else {
          apply({
            kind: 'playbackEnded',
            mode: 'conversation',
            turnComplete: chatStatusRef.current === 'idle',
          });
        }
      }, POST_PLAYBACK_MS);
    } catch (err) {
      if (ac.signal.aborted) return;
      fail(i18n.t('voice.error.synthesisFailed', { error: String(err) }));
    }
  }, [apply, fail]);

  // Observe streaming so `awaiting` can distinguish "my turn started" from
  // "the previous turn was already finished".
  useEffect(() => {
    if (chatStatus === 'streaming') sawStreamingRef.current = true;
  }, [chatStatus]);

  // Bubbles become speakable as they close, mid-turn. Declared BEFORE the
  // turnFinished effect so a bubble closed by `done` is queued in the same
  // commit that reports the turn over — effect ordering must not be able to
  // lose a bubble.
  useEffect(() => {
    if (modeRef.current !== 'conversation') return;
    if (phaseRef.current === 'idle') return;
    const { texts, cursor } = takeFinalizedBubbles(items, cursorRef.current);
    cursorRef.current = cursor;
    if (texts.length === 0) return;
    queueRef.current.push(...texts);
    apply({ kind: 'speechQueued', mode: 'conversation', canSpeak });
  }, [items, canSpeak, apply]);

  // Drive the awaiting → speaking/recording transition off the existing chat
  // reducer rather than adding protocol events.
  useEffect(() => {
    if (phase !== 'awaiting') return;
    if (chatStatus === 'error') {
      apply({ kind: 'failed', mode: 'conversation' });
      return;
    }
    apply({
      kind: 'turnFinished',
      mode: 'conversation',
      canSpeak,
      // The reducer sets status 'streaming' in the same batch as the send, so
      // reaching 'awaiting' says nothing about the turn being over. Without this
      // the loop advances mid-stream and speaks the previous reply.
      turnComplete: chatStatus === 'idle',
      sawStreaming: sawStreamingRef.current,
      confirmPending: pendingConfirmCount > 0,
      // Text queued but not yet played. Non-zero drives awaiting → speaking
      // regardless of turnComplete, so a bubble closed in the same commit as
      // the turn ending is never lost to effect ordering.
      pendingSpeech: queueRef.current.length,
    });
  }, [phase, chatStatus, pendingConfirmCount, canSpeak, apply]);

  // Perform the side effect each phase implies. One effect, so the phase is the
  // single source of truth for what the hook is doing.
  const prevPhase = useRef<VoicePhase>('idle');
  useEffect(() => {
    const from = prevPhase.current;
    prevPhase.current = phase;
    if (from === phase) return;
    if (phase === 'recording') startRecording();
    if (phase === 'speaking') void speakReply();
    if (phase === 'idle') {
      teardownCapture();
      stopPlayback();
      queueRef.current = [];
    }
  }, [phase, startRecording, speakReply, teardownCapture, stopPlayback]);

  useEffect(() => (deviceSpeaks ? unlockSpeechAtFirstTap() : undefined), [deviceSpeaks]);

  // Release the mic and stop audio if the component unmounts mid-loop.
  useEffect(
    () => () => {
      teardownCapture();
      stopPlayback();
    },
    [teardownCapture, stopPlayback],
  );

  const toggle = useCallback(() => {
    if (!available) return;
    const current = phaseRef.current;
    if (current === 'idle') {
      // An iPhone lets a page listen only from inside a tap, not from the effect that follows it.
      voiceFailedRef.current = false;
      if (modeRef.current === 'conversation' && voiceRef.current?.canSpeak) unlockPlayback();
      if (modeRef.current === 'conversation' && deviceRef.current.canRecord) unlockMicContext();
      if (deviceRef.current.listens) startRecording();
      apply({ kind: 'micClick', mode: modeRef.current });
      return;
    }
    if (current === 'recording' && modeRef.current === 'dictate') {
      apply({ kind: 'micClick', mode: 'dictate' });
      finishRecording();
      return;
    }
    apply({ kind: 'userStop', mode: modeRef.current });
  }, [available, apply, finishRecording, startRecording]);

  const changeMode = useCallback(
    (next: VoiceMode) => {
      apply({ kind: 'userStop', mode: modeRef.current });
      setMode(next);
    },
    [apply],
  );

  return {
    available,
    canSpeak,
    hearing,
    engine: device.canListen || device.voices.length > 0 ? engine : null,
    phase,
    mode,
    setMode: changeMode,
    toggle,
    error,
  };
}
