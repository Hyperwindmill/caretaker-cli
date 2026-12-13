// Task-agnostic Docker container primitives. The container NAME is always a
// parameter — this module knows nothing about tasks/projects, so a future
// agent-level isolation can reuse it with a different naming scheme + mount.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { commandEnv } from '../harness/tools/builtin/shell-env.js';

const exec = promisify(execFile);

/** Deterministic container name for a task — the caller's naming policy. */
export function containerName(taskId: string): string {
  return `caretaker-task-${taskId}`;
}

/** A docker container name, as docker itself accepts it. Checked wherever a
 *  name comes from outside (the `run --docker-container` option): it ends up
 *  inside a hook's shell line. */
export function isContainerName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name);
}

/** Where a host path sits inside the container. A POSIX path is the same on
 *  both sides (identical-path mount). A Windows drive path cannot exist in a
 *  Linux container, so `C:\\Users\\me\\wt` is mounted at, and worked in as,
 *  `/c/Users/me/wt` — the same form Claude Code normalizes Windows paths to in
 *  its permission rules. Never run on Windows by anyone yet. */
export function containerPath(hostPath: string): string {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(hostPath);
  if (!m) return hostPath;
  return `/${m[1]!.toLowerCase()}/${m[2]!.replace(/\\/g, '/')}`.replace(/\/+$/, '');
}

/** `docker run` argv. Mount is identical-path (`-v <root>:<root>`) so host and
 *  container agree on absolute paths. `--user` keeps written files owned by the
 *  host user (else root-owned files break the host WIP commit / review diff).
 *
 *  We keep the container alive with `sleep infinity`, but pass it via
 *  `--entrypoint sleep` (arg `infinity`) rather than as the CMD. A CMD only
 *  overrides the image's CMD, not its ENTRYPOINT: a product's runtime image
 *  commonly defines an ENTRYPOINT that boots services (apache/supervisord/…)
 *  and never `exec "$@"`s, so our `sleep infinity` would be swallowed as args,
 *  the entrypoint would run its services (and, under `--user`, fail to setuid to
 *  root and exit non-zero), and the container would die mid-bootstrap — taking
 *  every in-flight `docker exec` (bootstrap, the agent) down with it. Overriding
 *  the entrypoint makes PID 1 be `sleep infinity` regardless of the image, which
 *  is exactly what we want: caretaker uses the container as an isolated shell
 *  target via `docker exec`, not to run the image's service stack.
 *  ponytail: if an image lacks a matching /etc/passwd entry, set HOME=/tmp; tune when a real image needs it. */
export function containerRunArgs(
  name: string,
  image: string,
  mountRoot: string,
  workdir: string,
  uid?: number,
  gid?: number,
  extraMounts: string[] = [],
): string[] {
  const args = ['run', '-d', '--entrypoint', 'sleep'];
  if (typeof uid === 'number' && typeof gid === 'number') {
    args.push('--user', `${uid}:${gid}`);
  }
  args.push('-v', `${mountRoot}:${containerPath(mountRoot)}`);
  // Extra identical-path mounts (e.g. the git common dir, so a linked
  // worktree's gitdir resolves and in-container git works).
  for (const m of extraMounts) args.push('-v', `${m}:${containerPath(m)}`);
  args.push('-w', containerPath(workdir), '--name', name, image, 'infinity');
  return args;
}

export function containerExecArgs(name: string, cwd: string, cmd: string): string[] {
  return ['exec', '-w', containerPath(cwd), name, 'sh', '-lc', cmd];
}

/** Returns 'running' | 'stopped' | 'absent' for a container name. */
export async function containerState(name: string): Promise<'running' | 'stopped' | 'absent'> {
  try {
    const { stdout } = await exec('docker', ['inspect', '-f', '{{.State.Running}}', name], {
      env: commandEnv(),
    });
    return stdout.trim() === 'true' ? 'running' : 'stopped';
  } catch {
    return 'absent';
  }
}

/** Idempotent: reuse a running container of this name; recreate a stopped/absent one. */
export async function ensureContainer(
  name: string,
  image: string,
  mountRoot: string,
  workdir: string,
  extraMounts: string[] = [],
): Promise<void> {
  const state = await containerState(name);
  if (state === 'running') return;
  if (state === 'stopped') await removeContainer(name);
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  await exec('docker', containerRunArgs(name, image, mountRoot, workdir, uid, gid, extraMounts), {
    env: commandEnv(),
    maxBuffer: 8 * 1024 * 1024,
  });
}

/** True if `git` is on PATH inside the container. In-container git is
 *  best-effort — a minimal image may not ship it; the harness commits
 *  host-side regardless, so a missing git only affects the agent's own git
 *  commands (we warn it via the prompt). */
export async function containerHasGit(name: string): Promise<boolean> {
  const { exitCode } = await execInContainer(name, '/', 'command -v git', 5000);
  return exitCode === 0;
}

/** Run one command in the container. Never throws on a non-zero exit — returns
 *  the code + combined output, mirroring the bash tool's contract. `exitCode`
 *  is null when the exec client died to a signal instead of exiting — in
 *  practice the timeout, the only kill path this module's callers use — so
 *  callers can say "timed out" rather than misreporting an exit code. */
export async function execInContainer(
  name: string,
  cwd: string,
  cmd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ exitCode: number | null; output: string }> {
  try {
    const { stdout, stderr } = await exec('docker', containerExecArgs(name, cwd, cmd), {
      env: commandEnv(),
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      signal,
    });
    return { exitCode: 0, output: stdout + stderr };
  } catch (err) {
    const e = err as {
      code?: number | null;
      stdout?: string;
      stderr?: string;
      message?: string;
      killed?: boolean;
      signal?: string | null;
    };
    // `killed`/`signal`: the execFile client died to a signal, so there is no
    // child exit code to report. That means its timeout — except the stdio
    // maxBuffer kill, which is a normal "command failed" with a huge output.
    // Distinguish by the message so a timeout is never misreported and a
    // chatty command is never called a timeout.
    const timedOut = (e.killed || Boolean(e.signal)) && !String(e.message ?? '').includes('maxBuffer');
    const code = timedOut ? null : typeof e.code === 'number' ? e.code : 1;
    return { exitCode: code, output: (e.stdout ?? '') + (e.stderr ?? '') + (e.message ?? '') };
  }
}

/** Start a stopped container. The keep-alive is `sleep infinity` (see
 *  containerRunArgs), so a plain start revives it with its mounts intact —
 *  enough for `docker exec` (ensureContainer-style re-creation is not: it
 *  needs the image + mount roots, which a caller about to delete the worktree
 *  must not be reconstructing). Throws on failure; callers set the policy. */
export async function startContainer(name: string): Promise<void> {
  await exec('docker', ['start', name], { env: commandEnv() });
}

export async function removeContainer(name: string): Promise<void> {
  await exec('docker', ['rm', '-f', name], { env: commandEnv() }).catch(() => {});
}

/** True if a container of this name is currently running. */
export async function containerRunning(name: string): Promise<boolean> {
  return (await containerState(name)) === 'running';
}

/** True when the dockerImage value is a Dockerfile path rather than a pullable
 *  image ref. Image refs never start with '.', '/', or '\', so a leading one of
 *  those unambiguously marks a path (relative `./Dockerfile`, absolute, Windows). */
export function isDockerfilePath(image: string): boolean {
  return /^[./\\]/.test(image);
}

/** Build an image from a Dockerfile into `tag`. `contextDir` is the build
 *  context. Throws with the build output on failure so the caller can surface
 *  why setup broke (same policy as a failed bootstrap). */
export async function buildImage(
  dockerfilePath: string,
  contextDir: string,
  tag: string,
): Promise<void> {
  try {
    await exec('docker', ['build', '-f', dockerfilePath, '-t', tag, contextDir], {
      env: commandEnv(),
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = (e.stderr || e.stdout || e.message || '').toString().trim();
    throw new Error(`docker build failed for \`${dockerfilePath}\`:\n${detail}`);
  }
}

// PreToolUse hook: rewrite every Bash command so it runs inside the container.
// Mechanical (not a prompt instruction) — the agent cannot forget. argv:
// [container, workdir]. base64 dodges nested-quote hell in the wrapped command.
// The workdir is quoted (a path may hold spaces). On Windows the Bash tool is
// Git Bash, which would rewrite `/c/...` arguments into `C:/...` before docker
// sees them: MSYS_NO_PATHCONV turns that off for this one command.
export const DOCKER_BASH_HOOK_SCRIPT = `let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  const [container, workdir] = process.argv.slice(2);
  let cmd = '';
  try { cmd = JSON.parse(raw)?.tool_input?.command ?? ''; } catch { cmd = ''; }
  const b64 = Buffer.from(cmd, 'utf8').toString('base64');
  const pre = process.platform === 'win32' ? 'MSYS_NO_PATHCONV=1 ' : '';
  const wrapped = \`\${pre}docker exec -w "\${workdir}" \${container} sh -lc "echo \${b64} | base64 -d | sh"\`;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: wrapped } },
  }));
});
`;

export function dockerClaudeSettings(
  container: string,
  workdir: string,
  hookScriptPath: string,
): Record<string, unknown> {
  return {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          // Double quotes hold in sh and in cmd.exe alike.
          hooks: [{ type: 'command', command: `node "${hookScriptPath}" ${container} "${containerPath(workdir)}"` }],
        },
      ],
    },
  };
}

/** Confine claude-code file tools to the working dir. Bash is allowed (the docker
 *  hook contains it); readers/writers are path-scoped to workdir; mcp__task stays
 *  open. NOTE: Claude Code's Read/Edit/Write rule syntax uses `//path` for an
 *  ABSOLUTE path and `/path` for project-relative. `workdir` is absolute (leads
 *  with `/`), so the rule must be `//<workdir>/**` — hence the extra leading `/`.
 *  With a single slash the rule is read as project-relative, matches nothing, and
 *  `--permission-mode dontAsk` then denies every file-tool call (even in-workspace). */
export function dockerDevAllowlist(workdir: string): string[] {
  // containerPath is also Claude Code's own normal form of a Windows path
  // (`C:\\Users\\me` is matched as `/c/Users/me`), so one rule serves both.
  const scope = `/${containerPath(workdir)}/**`; // starts with '/', so this yields '//<abs>/**'
  return [
    `Read(${scope})`,
    `Edit(${scope})`,
    `Write(${scope})`,
    `MultiEdit(${scope})`,
    'Glob',
    'Grep',
    'mcp__task',
    'Bash',
  ];
}

