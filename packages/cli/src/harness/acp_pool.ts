// ACP agent process pool. Unlike claude -p (one process per turn + --resume),
// an ACP child is long-lived: spawn → initialize → session/new, then N
// session/prompt calls on the same child. One child per caretaker session
// (poolKey = `${agentId}:${sessionId}`); sessionId-less runs (tasks, sweep,
// headless one-shots) get an ephemeral child killed at end of run.
//
// Handlers are registered once per child at client() construction and route
// through a mutable `binding` the runner sets at turn start — turns on one
// session are serialized by the surfaces, so there is no race.
//
// Every ACP import goes through `@agentclientprotocol/sdk/unstable`: prompt
// `usage` (the context-window %) is an unstable ACP v1 feature, and SDK 2.x
// exposes only stable schemas and types from the package root.

import { spawn as nodeSpawn } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import {
  client,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientApp,
  type ClientConnection,
  type InitializeResponse,
  type SessionModeState,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionNotification,
  type Usage,
} from '@agentclientprotocol/sdk/unstable';
import type { ProviderConfig } from '../types.js';
import { modelsOf, type AcpModels } from './acp_models.js';
import { reasoningOf, type AcpReasoning } from './acp_reasoning.js';
import { mergeShellEnv } from './tools/builtin/shell-env.js';

export type TurnBinding = {
  /** null until session/new returns (drop nothing: the first updates can only
   *  belong to our session — one child, one session). */
  acpSessionId: string | null;
  onUpdate: (n: SessionNotification) => void | Promise<void>;
  /** The agent changed the options of the session, the model perhaps. */
  onOptions?: () => void;
  onPermission: (r: RequestPermissionRequest) => Promise<RequestPermissionResponse>;
};

export type AcpAgentHandle = {
  conn: ClientConnection;
  init: InitializeResponse;
  binding: { current: TurnBinding | null };
  /** ACP session id once created/loaded — reused across turns of this handle. */
  acpSessionId?: string;
  /** Set while the session has not received the context block: how many messages
   *  of the caretaker history it has not seen either. */
  contextOwed?: number;
  /** Whether its session was opened with the tools of a chat that coordinates. */
  coordinates?: boolean;
  /** The modes the session was created with, and the one last asked for. */
  modes?: SessionModeState | null;
  modeId?: string;
  /** The models the agent offers and the one in use, when it says them. */
  models?: AcpModels;
  /** The model last asked for, and the one the session had before. */
  wishedModel?: string;
  ownModel?: string;
  /** The same for the reasoning level (acp_reasoning.ts). `wishedLevel` is null
   *  when a change of model may have undone it. */
  reasoning?: AcpReasoning;
  wishedLevel?: string | null;
  ownLevel?: string;
  /** Last session-cumulative usage snapshot (per-turn usage is the diff). */
  lastUsage?: Usage;
  /** What the child was started with (`launchOf`). */
  launch: string;
  kill: () => void;
  lastUsed: number;
};

/** The program a provider runs. When it changes, as when its version is updated,
 *  an open conversation gets a new child at its next turn. */
const launchOf = (p: ProviderConfig): string => JSON.stringify([p.command, p.args ?? [], p.env ?? {}]);

// ─── connector (test hook, same pattern as claude_code_runner __setSpawn) ──
type Connector = (
  provider: ProviderConfig,
  app: ClientApp,
) => { conn: ClientConnection; kill: () => void; stderr?: () => string };

const defaultConnector: Connector = (provider, app) => {
  if (!provider.command) {
    throw new Error(
      `acp runner: provider "${provider.name}" has no command — set the ACP agent server executable (e.g. npx) in the provider settings`,
    );
  }
  const child = nodeSpawn(provider.command, provider.args ?? [], {
    // Same env policy as the claude-code runner: probed interactive-shell PATH
    // merged WITHOUT scrubbing secrets, so env-based auth survives; provider.env on top.
    env: { ...mergeShellEnv(process.env), ...provider.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderrTail = '';
  child.stderr?.on('data', (d: Buffer) => {
    stderrTail = (stderrTail + String(d)).slice(-4096);
  });
  child.on('error', (err) => {
    console.warn(`[acp] failed to start "${provider.command}": ${err.message}`);
    stderrTail ||= err.message;
    conn.close(); // or the handshake would wait for a process that is not there
  });
  child.on('close', (code) => {
    if (code !== 0 && code !== null && stderrTail) {
      console.warn(`[acp] "${provider.command}" exited ${code}: ${stderrTail.trim()}`);
    }
  });
  const stream = ndJsonStream(
    Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>,
  );
  const conn = app.connect(stream);
  return { conn, kill: () => child.kill('SIGTERM'), stderr: () => stderrTail.trim() };
};

let connector: Connector = defaultConnector;
export function __setConnector(fn: Connector): void {
  connector = fn;
}
export function __resetConnector(): void {
  connector = defaultConnector;
}

// ─── pool ───────────────────────────────────────────────────────────────
const pool = new Map<string, AcpAgentHandle>();
const IDLE_TTL_MS = 10 * 60_000;
let reaper: NodeJS.Timeout | null = null;

function ensureReaper(): void {
  if (reaper) return;
  reaper = setInterval(() => {
    const now = Date.now();
    for (const [key, h] of pool) {
      if (h.binding.current === null && now - h.lastUsed > IDLE_TTL_MS) {
        pool.delete(key);
        h.kill();
        h.conn.close();
      }
    }
  }, 60_000);
  reaper.unref?.();
}

async function createHandle(
  provider: ProviderConfig,
  onCommands?: (commands: unknown) => void,
  signal?: AbortSignal,
): Promise<AcpAgentHandle> {
  signal?.throwIfAborted();
  const binding: { current: TurnBinding | null } = { current: null };
  let handle: AcpAgentHandle | undefined;
  const app = client({ name: 'caretaker' })
    .onNotification('session/update', async (ctx) => {
      // Usually sent between session/new and the prompt, when no turn is bound.
      if (ctx.params.update.sessionUpdate === 'available_commands_update') {
        onCommands?.(ctx.params.update.availableCommands);
        return;
      }
      if (ctx.params.update.sessionUpdate === 'config_option_update' && handle) {
        handle.models = modelsOf(ctx.params.update) ?? handle.models;
        handle.reasoning = reasoningOf(ctx.params.update);
        binding.current?.onOptions?.();
        return;
      }
      const b = binding.current;
      if (!b) return;
      if (b.acpSessionId !== null && ctx.params.sessionId !== b.acpSessionId) return;
      await b.onUpdate(ctx.params);
    })
    .onRequest('session/request_permission', async (ctx) => {
      const b = binding.current;
      // No turn in flight: fail-safe cancel (never allow unattended).
      if (!b) return { outcome: { outcome: 'cancelled' as const } };
      return b.onPermission(ctx.params);
    });
  const { conn, kill, stderr } = connector(provider, app);
  signal?.addEventListener('abort', () => {
    kill();
    conn.close();
  });
  let init: InitializeResponse;
  try {
    init = await conn.agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {
        // v1 deliberately advertises neither fs nor terminal (see spec):
        // agent-side fs writes the same bind-mounted files; shell confinement
        // under docker is deny-execute + the bridge run_command tool.
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: 'caretaker', version: '1' },
    });
  } catch (err) {
    // A child that fails the handshake (not an ACP binary, crash at boot,
    // protocol mismatch) must not be leaked as a zombie process.
    kill();
    conn.close();
    // The child's stderr is the only diagnostic a crash-at-boot leaves behind
    // (e.g. Antigravity without --uid= aborts on "Group nobody not found");
    // "connection closed" alone sends the user hunting in the wrong place.
    const tail = stderr?.();
    if (tail) throw new Error(`${(err as Error)?.message ?? err} — agent stderr: ${tail.slice(-1500)}`);
    throw err;
  }
  handle = { conn, init, binding, launch: launchOf(provider), kill, lastUsed: Date.now() };
  return handle;
}

export async function acquireAcpAgent(
  provider: ProviderConfig,
  poolKey: string | null,
  /** The commands the agent advertises, for as long as the child lives. */
  onCommands?: (commands: unknown) => void,
  /** Ends the child when it aborts, also while it is starting. */
  signal?: AbortSignal,
): Promise<AcpAgentHandle> {
  if (poolKey) {
    if (pool.get(poolKey) && pool.get(poolKey)!.launch !== launchOf(provider)) dropAcpAgent(poolKey);
    const existing = pool.get(poolKey);
    if (existing) {
      if (!existing.conn.signal.aborted) {
        existing.lastUsed = Date.now();
        return existing;
      }
      pool.delete(poolKey); // dead child: recreate below
    }
  }
  const handle = await createHandle(provider, onCommands, signal);
  if (poolKey) {
    pool.set(poolKey, handle);
    ensureReaper();
    // Self-cleanup when the child dies on its own.
    void handle.conn.closed.then(() => {
      if (pool.get(poolKey) === handle) pool.delete(poolKey);
    });
  }
  return handle;
}

/** The live child of a conversation, if any. */
export function peekAcpAgent(poolKey: string): AcpAgentHandle | undefined {
  const handle = pool.get(poolKey);
  return handle?.conn.signal.aborted ? undefined : handle;
}

/** The next turn of a conversation starts another child. */
export function dropAcpAgent(poolKey: string): void {
  const handle = pool.get(poolKey);
  if (!handle) return;
  pool.delete(poolKey);
  handle.kill();
  handle.conn.close();
}

export function releaseAcpAgent(poolKey: string | null, handle: AcpAgentHandle): void {
  handle.lastUsed = Date.now();
  if (!poolKey) {
    handle.kill();
    handle.conn.close();
  }
}

export function __shutdownAcpPool(): void {
  for (const [key, h] of pool) {
    pool.delete(key);
    h.kill();
    h.conn.close();
  }
  if (reaper) {
    clearInterval(reaper);
    reaper = null;
  }
}
