// How ready the supervisor is, for every surface. An ACP agent is a program:
// one is started before it is needed and waits with an empty session, answers
// one question, and is replaced. No session is used twice, so a verdict never
// weighs on the next. Any other provider is ready as it is; what is kept of it
// is only whether it failed last time.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { releaseAcpAgent, type AcpAgentHandle } from '../acp_pool.js';
import { openAcpJudge } from '../acp_runner.js';
import { probeShellEnv } from '../tools/builtin/shell-env.js';

/** `dir`: an empty folder, because an ACP agent may read files on its own. */
export type Spare = { handle: AcpAgentHandle; dir: string };
/** `asleep`: nothing was asked for a while, so the program was closed. */
export type Readiness = { state: 'warming' | 'ready' | 'asleep' } | { state: 'failed'; failed: 'timeout' | 'error'; detail?: string };
type Failure = Extract<Readiness, { state: 'failed' }>;

type Seat = {
  spare?: Promise<Spare>;
  state: Readiness;
  /** The last verdict that did not come; the next one that does clears it. */
  trouble?: Failure;
  timer?: NodeJS.Timeout;
};

const START_TIMEOUT_MS = 60_000;
const IDLE_MS = 10 * 60_000;

/** One per way of judging, whatever the chats and windows that use it. */
const seats = new Map<string, Seat>();
const listeners = new Set<() => void>();

export function onReadiness(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const tell = () => listeners.forEach((fn) => fn());

const keyOf = (agent: AgentConfig, provider: ProviderConfig) =>
  JSON.stringify([provider, agent.model, agent.systemPrompt, agent.reasoning]);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The seat, kept for a while longer; then its program is closed. */
function seatOf(key: string): Seat {
  let seat = seats.get(key);
  if (!seat) seats.set(key, (seat = { state: { state: 'asleep' } }));
  const kept = seat;
  clearTimeout(kept.timer);
  kept.timer = setTimeout(() => {
    seats.delete(key);
    drop(kept);
    tell();
  }, IDLE_MS);
  kept.timer.unref();
  return kept;
}

function drop(seat: Seat): void {
  const { spare } = seat;
  seat.spare = undefined;
  spare?.then(closeSpare, () => {});
}

export async function closeSpare({ handle, dir }: Spare): Promise<void> {
  releaseAcpAgent(null, handle);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

async function open(agent: AgentConfig, provider: ProviderConfig, signal?: AbortSignal): Promise<Spare> {
  const start = new AbortController();
  const stop = () => start.abort();
  const timer = setTimeout(stop, START_TIMEOUT_MS);
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) stop();
  await probeShellEnv().catch(() => {}); // or the program may not be found on the PATH
  const dir = await mkdtemp(join(tmpdir(), 'caretaker-supervisor-'));
  try {
    return { handle: await openAcpJudge(agent, provider, dir, start.signal), dir };
  } catch (err) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw start.signal.aborted ? new DOMException('the agent did not start in time', 'TimeoutError') : err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Have a program ready for the next question; `agent` is an `asJudge` one. */
export function warmUp(agent: AgentConfig, provider: ProviderConfig): void {
  if (provider.type !== 'acp') return;
  const seat = seatOf(keyOf(agent, provider));
  if (seat.spare) return;
  const spare = open(agent, provider);
  seat.spare = spare;
  const become = (state: Readiness) => {
    if (seat.spare !== spare) return false; // taken, or closed
    seat.state = state;
    tell();
    return true;
  };
  become({ state: 'warming' });
  spare.then(
    (s) => {
      become({ state: 'ready' });
      void s.handle.conn.closed.then(() => {
        if (!become({ state: 'asleep' })) return;
        seat.spare = undefined;
        void closeSpare(s);
      });
    },
    (err) => {
      const timeout = err instanceof DOMException && err.name === 'TimeoutError';
      if (become({ state: 'failed', failed: timeout ? 'timeout' : 'error', detail: errorText(err) })) seat.spare = undefined;
    },
  );
}

/** The program that waits, or the one that is starting, or a new one; where one
 *  is kept ready, the next starts at once. The caller closes it. */
export async function takeSpare(agent: AgentConfig, provider: ProviderConfig, signal: AbortSignal): Promise<Spare> {
  const seat = seats.get(keyOf(agent, provider));
  const waiting = seat?.spare;
  if (seat) {
    seat.spare = undefined;
    warmUp(agent, provider);
  }
  if (!waiting) return open(agent, provider, signal);
  const spare = await new Promise<Spare>((resolve, reject) => {
    const stop = () => {
      waiting.then(closeSpare, () => {});
      reject(signal.reason);
    };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    waiting.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
  if (!spare.handle.conn.signal.aborted) return spare;
  await closeSpare(spare);
  return open(agent, provider, signal);
}

/** How a verdict went: `failed` when the judge could not be reached. */
export function noteVerdict(agent: AgentConfig, provider: ProviderConfig, failed?: 'timeout' | 'error', detail?: string): void {
  const key = keyOf(agent, provider);
  if (!failed && !seats.get(key)?.trouble) return;
  seatOf(key).trouble = failed && { state: 'failed', failed, detail };
  tell();
}

export function readiness(agent: AgentConfig, provider: ProviderConfig): Readiness {
  const seat = seats.get(keyOf(agent, provider));
  return seat?.trouble ?? (provider.type === 'acp' ? (seat?.state ?? { state: 'asleep' }) : { state: 'ready' });
}

export function __closeStandby(): void {
  for (const seat of seats.values()) {
    clearTimeout(seat.timer);
    drop(seat);
  }
  seats.clear();
}
