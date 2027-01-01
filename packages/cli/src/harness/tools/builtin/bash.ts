import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import type { Tool } from '../types.js';
import { commandEnv } from './shell-env.js';
import { containerExecArgs, killInContainer } from '../../../lib/docker.js';

const DEFAULT_TIMEOUT_MS = 30_000;
/** Cap on stdout+stderr we echo back to the model. The harness applies a
 *  separate global cap on tool results; this keeps memory bounded inside
 *  the bash tool itself for very chatty commands. */
const MAX_OUTPUT_BYTES = 50_000;
/** After SIGTERM to the process group, how long a member may take to exit
 *  before the group gets SIGKILL. */
const KILL_GRACE_MS = 2_000;

/** Process groups of host commands still running, killed when caretaker exits:
 *  a detached group no longer receives the terminal's Ctrl-C. */
const liveGroups = new Set<number>();
let exitHookInstalled = false;

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal); // negative pid = the whole process group
  } catch {
    // Group already gone.
  }
}

function trackGroup(pid: number): void {
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.on('exit', () => {
      for (const g of liveGroups) killGroup(g, 'SIGKILL');
    });
  }
  liveGroups.add(pid);
}

/**
 * Build the environment for bash subprocesses. Delegates to the shared
 * `commandEnv()` so the bash tool and the task bootstrap/git helpers use
 * one scrub + probe-merge policy.
 */
function bashEnv(): NodeJS.ProcessEnv {
  return commandEnv();
}

export const bashTool: Tool = {
  name: 'bash',
  description:
    'Execute a shell command in the working directory. Returns the exit code, ' +
    'stdout and stderr concatenated. Output is capped at ~50 KB; the command ' +
    'is killed after the timeout.',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to execute.' },
      timeoutMs: {
        type: 'number',
        description: `Timeout in milliseconds. Default ${DEFAULT_TIMEOUT_MS}.`,
      },
    },
    required: ['command'],
    additionalProperties: false,
  },
  dangerous: true,
  async execute(args, ctx) {
    const a = args as { command?: unknown; timeoutMs?: unknown };
    if (typeof a.command !== 'string' || !a.command.trim()) {
      return { content: 'Error: command must be a non-empty string' };
    }
    const timeout =
      typeof a.timeoutMs === 'number' && Number.isFinite(a.timeoutMs) && a.timeoutMs > 0
        ? a.timeoutMs
        : DEFAULT_TIMEOUT_MS;

    if (ctx.containerSetup) {
      // The first time it may have to download the image.
      const stopped = new Promise<'stopped'>((resolve) => {
        if (ctx.signal.aborted) resolve('stopped');
        else ctx.signal.addEventListener('abort', () => resolve('stopped'), { once: true });
      });
      try {
        if ((await Promise.race([ctx.containerSetup.prepare(ctx.workingDir), stopped])) === 'stopped') return { content: '[aborted]\n' };
      } catch (err) {
        return { content: `Error: the command was not run, its Docker container is not available. ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    return await new Promise((resolve) => {
      // On Linux, use bash -c with the probed interactive shell environment
      // to capture PATH and version manager variables (NVM, volta, fnm, etc.).
      // On Windows, fall back to cmd.exe via shell:true. On macOS, login
      // shells source profiles correctly so we use the default env.
      // Docker isolation (run-level): route the command through the task
      // container instead of the host. Precedes the platform branch — when a
      // container is set we always use `docker exec`.
      const isWindows = process.platform === 'win32';
      const tag = randomUUID();
      const child = ctx.dockerContainer
        ? spawn('docker', containerExecArgs(ctx.dockerContainer, ctx.workingDir, a.command as string, tag), {
            stdio: ['ignore', 'pipe', 'pipe'],
            env: bashEnv(),
          })
        : isWindows
          ? spawn(a.command as string, [], {
              cwd: ctx.workingDir,
              shell: true,
              stdio: ['ignore', 'pipe', 'pipe'],
              env: bashEnv(),
            })
          : spawn('bash', ['-c', a.command as string], {
              cwd: ctx.workingDir,
              stdio: ['ignore', 'pipe', 'pipe'],
              env: bashEnv(),
              // Own process group, so timeout/abort reach whatever the command
              // started — a grandchild holding the pipes would otherwise keep
              // the call open long after the shell died.
              detached: true,
            });
      // ponytail: Windows keeps the single-process kill.
      const groupPid = !ctx.dockerContainer && !isWindows ? child.pid : undefined;
      if (groupPid) trackGroup(groupPid);

      const decoder = new StringDecoder('utf8');
      let out = '';
      let truncated = false;
      const append = (chunk: Buffer) => {
        if (truncated) return;
        const room = MAX_OUTPUT_BYTES - out.length;
        if (room <= 0) {
          truncated = true;
          return;
        }
        const s = decoder.write(chunk);
        if (s.length > room) {
          out += s.slice(0, room);
          truncated = true;
        } else {
          out += s;
        }
      };
      child.stdout?.on('data', append);
      child.stderr?.on('data', append);

      let killReason: 'timeout' | 'abort' | null = null;
      const releasePipes = () => {
        child.stdout?.destroy();
        child.stderr?.destroy();
      };
      const stop = (reason: 'timeout' | 'abort') => {
        if (killReason) return;
        killReason = reason;
        // The shell already exited and something else holds the pipes (a
        // background job, or a process that left our group): 'exit' is past.
        if (child.exitCode !== null || child.signalCode !== null) releasePipes();
        if (ctx.dockerContainer) void killInContainer(ctx.dockerContainer, tag);
        if (!groupPid) {
          child.kill('SIGTERM');
          return;
        }
        killGroup(groupPid, 'SIGTERM');
        setTimeout(() => {
          killGroup(groupPid, 'SIGKILL');
          liveGroups.delete(groupPid);
        }, KILL_GRACE_MS).unref();
      };
      const timer = setTimeout(() => stop('timeout'), timeout);
      const onAbort = () => stop('abort');
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      let settled = false;
      const settle = (content: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal.removeEventListener('abort', onAbort);
        resolve({ content });
      };

      child.on('error', (err) => {
        if (groupPid) liveGroups.delete(groupPid);
        settle(`Error: failed to spawn shell: ${err.message}`);
      });

      // Once we killed the command, its exit is the end of the call: whoever
      // still holds our pipes must not keep it open ('close' waits for them).
      child.on('exit', () => {
        if (killReason) releasePipes();
      });

      child.on('close', (code, signal) => {
        if (groupPid && !killReason) liveGroups.delete(groupPid);
        const flushed = decoder.end();
        if (flushed && !truncated) {
          const room = MAX_OUTPUT_BYTES - out.length;
          if (room > 0) out += flushed.slice(0, room);
        }
        const status =
          killReason === 'timeout'
            ? `[killed after ${timeout}ms timeout]`
            : killReason === 'abort'
              ? `[aborted]`
              : signal
                ? `[exit signal: ${signal}]`
                : `[exit ${code}]`;
        const tail = truncated ? `\n[...output truncated at ${MAX_OUTPUT_BYTES} bytes]` : '';
        settle(`${status}\n${out}${tail}`);
      });
    });
  },
};
