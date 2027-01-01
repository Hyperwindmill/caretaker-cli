import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { rm, mkdir, readdir, rename, realpath } from 'node:fs/promises';
import { join, relative, dirname, basename, isAbsolute } from 'node:path';
import { dataDir } from '../store/db.js';
import { commandEnv } from '../harness/tools/builtin/shell-env.js';
import { execInContainer } from './docker.js';
import { decrypt, isEncrypted } from './encryption.js';

const exec = promisify(execFile);

export async function git(
  cwd: string,
  args: string[],
  extraEnv?: Record<string, string>,
  timeout?: number,
): Promise<string> {
  const { stdout } = await exec('git', args, {
    cwd,
    env: { ...commandEnv(), ...extraEnv },
    maxBuffer: 32 * 1024 * 1024,
    timeout,
  });
  return stdout.trim();
}

export async function isGitRepo(dir: string): Promise<boolean> {
  try {
    return (await git(dir, ['rev-parse', '--is-inside-work-tree'])) === 'true';
  } catch {
    return false;
  }
}

// Inline credential helper: git shells this out and reads username/password
// from stdout. The token travels only in the child env (CARETAKER_GIT_TOKEN)
// — never on argv (visible in `ps`), never in .git/config.
const CRED_HELPER = '!f(){ echo username=x-access-token; echo password=$CARETAKER_GIT_TOKEN; }; f';

export function gitAuthArgs(hasToken: boolean): string[] {
  if (!hasToken) return [];
  // First -c clears any configured helpers so ours is the only one consulted —
  // a system helper answering first with stale credentials would shadow the token.
  return ['-c', 'credential.helper=', '-c', `credential.helper=${CRED_HELPER}`];
}

export function gitAuthEnv(token?: string | null): Record<string, string> {
  // GIT_TERMINAL_PROMPT=0: the scheduler must never hang on an interactive
  // username/password prompt — fail fast with a real error instead.
  const env: Record<string, string> = { GIT_TERMINAL_PROMPT: '0' };
  if (token) env.CARETAKER_GIT_TOKEN = isEncrypted(token) ? decrypt(token) : token;
  return env;
}

// Network ops only: a hung TCP connection would hold syncingProjects and the
// task lock until the OS timeout. Local git commands stay unbounded on purpose
// (a worktree add on a huge repo is slow but legitimate).
const NET_TIMEOUT_MS = 120_000;

/** Network git ops (clone/fetch/pull/push): auth + a readable error carrying
 *  git's stderr, which becomes blockedReason / UI copy downstream. */
async function netGit(cwd: string, args: string[], token?: string | null, env?: Record<string, string>): Promise<string> {
  try {
    return await git(cwd, [...gitAuthArgs(!!token), ...args], { ...env, ...gitAuthEnv(token) }, NET_TIMEOUT_MS);
  } catch (err) {
    const e = err as { stderr?: string; message?: string; killed?: boolean };
    const detail = e.killed
      ? `timed out after ${NET_TIMEOUT_MS / 1000}s`
      : (e.stderr || e.message || String(err)).toString().trim();
    const verb = args.find((a, i) => a !== '-c' && args[i - 1] !== '-c');
    throw new Error(`git ${verb} failed: ${detail}`);
  }
}

/**
 * Last line of defence before a remote URL reaches git. Form and API
 * validation are UX; this is the enforcement point, because a URL git accepts
 * gets written into `.git/config` and passed on argv. Anything that put a
 * credential-bearing URL into the config by another route — a hand-edited
 * `caretaker.json`, a surface whose save path lacks the check, a restored
 * backup — is stopped here rather than leaking the secret.
 */
function assertCleanRemoteUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return; // No scheme: a filesystem path, which cannot carry credentials.
  }
  if (parsed.username || parsed.password) {
    throw new Error(
      'Refusing to use a repository URL with embedded credentials: git would store it in .git/config and expose it in the process list. Remove the credentials from the URL and use the access token field.',
    );
  }
  // Deliberately NOT enforcing https here — that transport policy belongs to
  // config validation (lib/repo_url.ts). A filesystem path is a legitimate
  // remote for a local mirror and for the tests.
}

/** For a git command of ours in a worktree an agent works in, maybe from a
 *  container: hooks it could have written are not for the host to run. Those are
 *  in the worktree (`core.hooksPath`, as husky sets it) or in the git directory
 *  outside `hooks`, which a container has a copy of (`gitPrivateDirs`). The
 *  user's own, there or in a folder elsewhere, still run. */
async function trustedHooks(worktreePath: string): Promise<string[]> {
  const real = (p: string) => realpath(p).catch(() => p);
  const common = await gitCommonDir(worktreePath);
  if (!common) return ['-c', 'core.hooksPath=/dev/null'];
  const own = join(common, 'hooks');
  const [used, root, shared, ownReal] = await Promise.all(
    [await git(worktreePath, ['rev-parse', '--path-format=absolute', '--git-path', 'hooks']), worktreePath, common, own].map(real),
  );
  const within = (dir: string) => !relative(dir, used).startsWith('..') && !isAbsolute(relative(dir, used));
  return used !== ownReal && (within(root) || within(shared)) ? ['-c', `core.hooksPath=${own}`] : [];
}

/** What a container that mounts this git directory gets a copy of. */
export async function gitPrivateDirs(commonDir: string): Promise<string[]> {
  const hooks = join(commonDir, 'hooks');
  await mkdir(hooks, { recursive: true });
  return [hooks];
}

export async function pushBranch(
  worktreePath: string,
  branch: string,
  repo: { url: string; token?: string | null },
): Promise<void> {
  assertCleanRemoteUrl(repo.url);
  // Push to the configured URL, not "origin": correct even when workingDir is a
  // pre-existing local repo whose origin points elsewhere.
  await netGit(worktreePath, [...(await trustedHooks(worktreePath)), 'push', repo.url, `${branch}:${branch}`], repo.token);
}

export interface RequestRemote {
  url: string;
  token?: string | null;
  /** One more sign-in to ask after the user's own, where there is no token, and what it needs. */
  helper?: string;
  env?: Record<string, string>;
}

/** One commit to the branch of that name. */
export async function pushCommit(
  dir: string,
  commit: string,
  branch: string,
  repo: RequestRemote,
): Promise<void> {
  assertCleanRemoteUrl(repo.url);
  const helper = !repo.token && repo.helper ? ['-c', `credential.helper=${repo.helper}`] : [];
  await netGit(dir, [...helper, 'push', repo.url, `${commit}:refs/heads/${branch}`], repo.token, repo.env);
}

/** The two branches of a request as its remote has them: what it goes into in
 *  `origin/<base>`, and the task's own forward to what was added there. Each as
 *  far as it goes: one that is checked out, or has gone another way, stays. */
export async function fetchRequest(
  dir: string,
  branch: string,
  base: string,
  repo: RequestRemote,
): Promise<void> {
  assertCleanRemoteUrl(repo.url);
  const helper = !repo.token && repo.helper ? ['-c', `credential.helper=${repo.helper}`] : [];
  for (const ref of [`+refs/heads/${base}:refs/remotes/origin/${base}`, `refs/heads/${branch}:refs/heads/${branch}`]) {
    await netGit(dir, [...helper, 'fetch', '--no-tags', repo.url, ref], repo.token, repo.env).catch(() => {});
  }
}

export function projectWorkingDir(project: {
  id: string;
  workingDir?: string | null;
  repositoryUrl?: string | null;
}): string {
  const dir = (project.workingDir || '').trim();
  if (dir) return dir;
  // Remote-backed with no explicit dir: managed clone under the data dir.
  // Resolved at call time (dataDir() follows CARETAKER_HOME), never persisted.
  if ((project.repositoryUrl || '').trim()) return join(dataDir(), 'repos', project.id);
  return '';
}

/**
 * The clone directory caretaker owns for this project, or null when the repo
 * lives in a user-chosen `workingDir` (or the project isn't remote-backed).
 * The delete path uses this: anything non-null is caretaker's to remove,
 * anything null must never be touched.
 */
export function managedRepoDir(project: {
  id: string;
  workingDir?: string | null;
  repositoryUrl?: string | null;
}): string | null {
  if ((project.workingDir || '').trim()) return null;
  return projectWorkingDir(project) || null;
}

export type ProjectRepoStatus ={ state: 'absent' | 'cloned' | 'broken'; branch?: string; commit?: string };

export async function projectRepoStatus(project: {
  id: string;
  workingDir?: string | null;
  repositoryUrl?: string | null;
}): Promise<ProjectRepoStatus> {
  const dest = projectWorkingDir(project);
  if (!dest) return { state: 'absent' };
  let entries: string[];
  try {
    entries = await readdir(dest);
  } catch {
    return { state: 'absent' };
  }
  if (entries.length === 0) return { state: 'absent' };
  if (!(await isGitRepo(dest))) return { state: 'broken' };
  try {
    const branch = await git(dest, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const commit = await git(dest, ['rev-parse', '--short', 'HEAD']);
    return { state: 'cloned', branch, commit };
  } catch {
    return { state: 'cloned' };
  }
}

export type SyncProgress = {
  step: 'clean' | 'clone' | 'pull' | 'done' | 'error';
  message: string;
  status?: ProjectRepoStatus;
};

/**
 * Clone-or-pull a remote-backed project's repository. Progress is yielded for
 * the ndjson endpoint; the heartbeat just drains it. Throws on failure —
 * callers turn that into a blocked task / in-band error line.
 */
export async function* syncProjectRepo(project: {
  id: string;
  workingDir?: string | null;
  repositoryUrl?: string | null;
  repositoryToken?: string | null;
}): AsyncGenerator<SyncProgress> {
  const url = (project.repositoryUrl || '').trim();
  if (!url) throw new Error('Project has no repository URL');
  assertCleanRemoteUrl(url);
  const dest = projectWorkingDir(project);
  const token = project.repositoryToken;
  let status = await projectRepoStatus(project);

  if (status.state === 'broken') {
    // Auto-wipe only the managed default path. A user-chosen workingDir that
    // isn't a repo could be anything (Documents, home…) — never delete it.
    if ((project.workingDir || '').trim()) {
      throw new Error(
        `Directory ${dest} exists but is not a git repository. ` +
          `Refusing to overwrite a user-chosen directory — point the project at an empty or valid path.`,
      );
    }
    yield { step: 'clean', message: `Removing broken checkout at ${dest}` };
    await rm(dest, { recursive: true, force: true });
    status = { state: 'absent' };
  }

  if (status.state === 'absent') {
    const parent = dirname(dest);
    await mkdir(parent, { recursive: true });
    // Sweep temp dirs left by crashed clones (`<name>.cloning-<pid>`).
    for (const entry of await readdir(parent)) {
      if (entry.startsWith(`${basename(dest)}.cloning-`)) {
        yield { step: 'clean', message: `Removing stale temp clone ${entry}` };
        await rm(join(parent, entry), { recursive: true, force: true });
      }
    }
    const tmp = `${dest}.cloning-${process.pid}`;
    yield { step: 'clone', message: `Cloning ${url}` };
    await netGit(parent, ['clone', url, tmp], token);
    // Atomic hand-over: the destination only ever appears as a complete clone.
    await rm(dest, { recursive: true, force: true }); // absent = missing or empty dir
    await rename(tmp, dest);
  } else {
    // Realign `origin` to the configured URL before touching the network:
    // fetch/pull talk to whatever origin is, and the credential helper answers
    // for ANY host it's asked about (no host matching). An inherited or
    // pre-existing clone pointing elsewhere would be offered the project's
    // token — confused deputy. `url` already passed assertCleanRemoteUrl.
    const currentOrigin = await git(dest, ['remote', 'get-url', 'origin']).catch(() => null);
    if (currentOrigin !== url) {
      await git(dest, ['remote', currentOrigin === null ? 'add' : 'set-url', 'origin', url]);
      yield { step: 'clean', message: `Realigned origin to ${url}` };
    }
    yield { step: 'pull', message: 'Fetching and fast-forwarding' };
    await netGit(dest, ['fetch', 'origin'], token);
    try {
      await netGit(dest, ['pull', '--ff-only'], token);
    } catch (e) {
      // Diverged (upstream force-push, stray local commit, realigned origin):
      // ff-only then fails identically on every retry, so without a self-heal
      // the project is stuck until someone deletes the dir by hand. Only
      // caretaker writes to the MANAGED clone (tasks work in worktrees), so
      // there is no user work to lose. A user-chosen workingDir is never reset
      // — same rule as the `broken` wipe above.
      if ((project.workingDir || '').trim()) throw e;
      const upstream = await git(dest, ['rev-parse', '--abbrev-ref', '@{upstream}']).catch(() => null);
      if (!upstream) throw e;
      yield { step: 'clean', message: `Diverged from ${upstream} — resetting the managed clone` };
      await git(dest, ['reset', '--hard', upstream]);
    }
  }

  yield { step: 'done', message: `Repository ready at ${dest}`, status: await projectRepoStatus(project) };
}

export function slug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'task'
  );
}

function worktreePathFor(taskId: string): string {
  return join(dataDir(), 'worktrees', taskId); // task id is already <projectId>-<seq>
}

/**
 * Absolute git common dir for a (linked) worktree — the main repo's shared
 * `.git`, which holds the object store and `worktrees/<id>`. A worktree's own
 * `.git` file points inside here, so mounting this path into a container (at
 * an identical path) is what makes in-container git resolve. Returns null when
 * it can't be determined (e.g. not a git dir).
 */
export async function gitCommonDir(worktreePath: string): Promise<string | null> {
  try {
    return await git(worktreePath, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  } catch {
    return null;
  }
}

/** The repository's own checkout, from any of its worktrees. */
export async function mainCheckout(dir: string): Promise<string | undefined> {
  const common = await gitCommonDir(dir);
  if (!common) return undefined;
  return basename(common) === '.git' ? dirname(common) : common;
}

export interface GitHead {
  /** Absent when no branch is checked out. */
  branch?: string;
  /** Abbreviated; absent in a repository without commits. */
  commit?: string;
}

/** What is checked out where `dir` is; null outside a repository. */
export async function gitHead(dir: string): Promise<GitHead | null> {
  if (!(await isGitRepo(dir))) return null;
  const ask = (...args: string[]) => git(dir, args).catch(() => '');
  const [branch, commit] = await Promise.all([ask('symbolic-ref', '--quiet', '--short', 'HEAD'), ask('rev-parse', '--verify', '--quiet', '--short', 'HEAD')]);
  return { ...(branch ? { branch } : {}), ...(commit ? { commit } : {}) };
}

export async function agentDirIn(worktreePath: string, projectWorkingDir: string): Promise<string> {
  // Preserve a sub-directory working dir when the project points below the repo root.
  const repoRoot = await git(projectWorkingDir, ['rev-parse', '--show-toplevel']);
  const rel = await relativeToRepo(repoRoot, projectWorkingDir);
  return rel ? join(worktreePath, rel) : worktreePath;
}

// git reports the top level with symlinks resolved (on macOS /var/… is really
// /private/var/…): compare against the resolved project dir, or a symlinked
// path yields a bogus `../../…` relative path.
async function relativeToRepo(repoRoot: string, projectWorkingDir: string): Promise<string> {
  return relative(repoRoot, await realpath(projectWorkingDir));
}

export class BranchDivergedError extends Error {
  constructor(branch: string) {
    super(`Task branch "${branch}" diverged from origin/${branch}: it has local commits the remote lacks and the remote has commits the local branch lacks. Reconcile the branch by hand, then unblock the task.`);
    this.name = 'BranchDivergedError';
  }
}

export async function isAncestor(cwd: string, a: string, b: string): Promise<boolean> {
  try {
    await git(cwd, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch {
    return false;
  }
}

export async function ensureWorktree(
  projectWorkingDir: string,
  taskId: string,
  title: string,
  existingBranch?: string | null,
): Promise<{ branch: string; worktreePath: string; agentWorkingDir: string }> {
  const repoRoot = await git(projectWorkingDir, ['rev-parse', '--show-toplevel']);
  // The persisted branch is authoritative: re-deriving under the new id scheme
  // would produce a different name and orphan a lost-path task's commits.
  const branch = existingBranch || `caretaker/task-${taskId}-${slug(title)}`;
  const worktreePath = worktreePathFor(taskId);

  try {
    await git(repoRoot, ['worktree', 'add', '-b', branch, worktreePath, 'HEAD']);
  } catch {
    // Branch may already exist from a previous run whose path field was lost — reuse it.
    await git(repoRoot, ['worktree', 'add', worktreePath, branch]);
    // Reused branch: catch up with a remote that moved while the task was finished.
    // No fetch here — syncProjectRepo already refreshed origin/<branch>.
    const remoteRef = `refs/remotes/origin/${branch}`;
    const hasRemote = await git(worktreePath, ['rev-parse', '--verify', '--quiet', remoteRef]).then(() => true, () => false);
    if (hasRemote && !(await isAncestor(worktreePath, remoteRef, 'HEAD'))) {
      if (await isAncestor(worktreePath, 'HEAD', remoteRef)) {
        await git(worktreePath, ['merge', '--ff-only', remoteRef]);
      } else {
        // Leave nothing behind: the next attempt must find the path free and the branch unlocked.
        await git(repoRoot, ['worktree', 'remove', '--force', worktreePath]);
        throw new BranchDivergedError(branch);
      }
    }
  }

  const rel = await relativeToRepo(repoRoot, projectWorkingDir);
  const agentWorkingDir = rel ? join(worktreePath, rel) : worktreePath;
  return { branch, worktreePath, agentWorkingDir };
}

/**
 * Run project bootstrap commands once in a freshly created worktree, in order.
 * Stops at the first non-zero exit and throws with the failed command + its
 * output, so the caller can surface why setup failed. Each command gets a
 * generous timeout so a hung install can't wedge the scheduler tick.
 * ponytail: 10-min per-command timeout; make it configurable if a real project needs longer.
 */
export async function runBootstrap(
  cwd: string,
  commands: string[],
  dockerContainer?: string,
  { signal, onCommand }: { signal?: AbortSignal; onCommand?: (command: string) => void } = {},
): Promise<void> {
  for (const command of commands) {
    const cmd = command.trim();
    if (!cmd) continue;
    signal?.throwIfAborted();
    onCommand?.(cmd);
    const { exitCode, output } = dockerContainer
      ? await execInContainer(dockerContainer, cwd, cmd, BOOTSTRAP_TIMEOUT_MS, signal)
      : await runShellEntry(cmd, cwd, BOOTSTRAP_TIMEOUT_MS, signal);
    signal?.throwIfAborted();
    if (exitCode !== 0) throw new Error(`Bootstrap command failed: \`${cmd}\`\n${output.trim()}`);
  }
}
const BOOTSTRAP_TIMEOUT_MS = 10 * 60 * 1000;

export interface TeardownFailure {
  command: string;
  /** null = killed by the per-entry timeout. */
  exitCode: number | null;
  /** Last TEARDOWN_OUTPUT_CHARS of combined stdout+stderr. */
  output: string;
}

// ponytail: fixed 5-min per-entry timeout; make it configurable if a real project needs longer.
export const TEARDOWN_TIMEOUT_MS = 5 * 60 * 1000;
const TEARDOWN_OUTPUT_CHARS = 2000;

/** Run one host bootstrap or teardown entry in its own process group, bound by timeout.
 *  Settles on 'exit' (not 'close') so a grandchild holding the pipes cannot
 *  delay the result; on timeout the whole group is killed and our pipe ends
 *  destroyed, so a hung entry can never stall the scheduler. */
async function runShellEntry(
  cmd: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ exitCode: number | null; output: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let output = '';
    let child: ReturnType<typeof spawn>;
    if (process.platform === 'win32') {
      child = spawn(cmd, {
        cwd,
        env: commandEnv(),
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else {
      child = spawn('/bin/sh', ['-c', cmd], {
        cwd,
        env: commandEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true, // own process group, so the group kill below reaches grandchildren
      });
    }
    const tail = () => output.slice(-TEARDOWN_OUTPUT_CHARS);
    const keep = (chunk: Buffer) => {
      // Keep only the last TEARDOWN_OUTPUT_CHARS * 2 while accumulating, so a
      // chatty command cannot grow memory unbounded over its lifetime.
      output = (output + chunk.toString()).slice(-TEARDOWN_OUTPUT_CHARS * 2);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);

    const settle = (result: { exitCode: number | null; output: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const kill = (why: string) => {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid!, 'SIGKILL'); // negative pid = the whole group
      } catch {
        // Already dead / not a group leader: best effort only.
        child.kill('SIGKILL');
      }
      // Our ends of the pipes must not wait for whoever still holds them.
      child.stdout?.destroy();
      child.stderr?.destroy();
      settle({
        exitCode: null,
        output: `${tail()}\n[${why}]`,
      });
    };
    const timer = setTimeout(() => kill(`timed out after ${Math.round(timeoutMs / 1000)}s`), timeoutMs);
    const onAbort = () => kill('stopped');
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      // Spawn failure (bad cwd, missing shell): record and move on.
      settle({ exitCode: 1, output: String(err.message) });
    });
    child.on('exit', (code) => {
      // 'exit', not 'close': settle as soon as the shell is gone, even if a
      // grandchild still holds the stdout/stderr pipes open.
      settle({ exitCode: code ?? 1, output: tail() });
    });
  });
}

/** Run every teardown entry in order; never throws, never stops early. */
export async function runTeardown(
  cwd: string,
  commands: string[],
  dockerContainer?: string,
  timeoutMs = TEARDOWN_TIMEOUT_MS,
): Promise<TeardownFailure[]> {
  const failures: TeardownFailure[] = [];
  for (const command of commands) {
    const cmd = command.trim();
    if (!cmd) continue;
    if (dockerContainer) {
      // The docker exec client is killed by the timeout (exitCode null — no
      // child exit exists to report); the in-container process dies with the
      // container, which removal takes right after. Same timeout marker as
      // the host path, so the failure reads identically either way.
      const { exitCode, output } = await execInContainer(dockerContainer, cwd, cmd, timeoutMs);
      if (exitCode !== 0) {
        const marker = exitCode === null ? `\n[timed out after ${Math.round(timeoutMs / 1000)}s]` : '';
        failures.push({
          command: cmd,
          exitCode,
          output: (output.slice(-TEARDOWN_OUTPUT_CHARS) + marker).trim(),
        });
      }
      continue;
    }
    const { exitCode, output } = await runShellEntry(cmd, cwd, timeoutMs);
    if (exitCode !== 0) {
      failures.push({ command: cmd, exitCode, output: output.trim() });
    }
  }
  return failures;
}

export async function hasGitIdentity(cwd: string): Promise<boolean> {
  try {
    const [name, email] = await Promise.all([
      git(cwd, ['config', 'user.name']),
      git(cwd, ['config', 'user.email']),
    ]);
    return name.length > 0 && email.length > 0;
  } catch {
    return false;
  }
}

export async function commitWip(worktreePath: string, title: string): Promise<boolean> {
  // The file system monitor is a program too, named in a file the agent can write.
  const config = [...(await trustedHooks(worktreePath)), '-c', 'core.fsmonitor=false'];
  const status = await git(worktreePath, [...config, 'status', '--porcelain']);
  if (!status) return false;
  await git(worktreePath, [...config, 'add', '-A']);
  // --no-verify: these are machine-made WIP commits; the repo's pre-commit hooks
  // (husky, lint-staged) belong on the user's real commit/merge after review, not here.
  // Inject a fallback identity ONLY when the repo has none configured — never override the user's.
  const idArgs = (await hasGitIdentity(worktreePath))
    ? []
    : ['-c', 'user.name=Caretaker', '-c', 'user.email=caretaker@localhost'];
  // "chore(auto):" instead of "wip:" — wip is not a conventional-commits type,
  // so commitlint-style hooks and wip-detecting tools warn on it downstream.
  await git(worktreePath, [...config, ...idArgs, 'commit', '--no-verify', '-m', `chore(auto): ${title}`]);
  return true;
}

export async function finalizeDone(worktreePath: string): Promise<void> {
  let mainRepo: string;
  try {
    const commonDir = await git(worktreePath, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    mainRepo = dirname(commonDir); // .../<repo>/.git -> .../<repo>
  } catch {
    await rm(worktreePath, { recursive: true, force: true });
    return;
  }
  try {
    await git(mainRepo, ['worktree', 'remove', '--force', worktreePath]);
  } catch {
    // Metadata inconsistent (e.g. dir already gone): force cleanup + prune.
    await rm(worktreePath, { recursive: true, force: true });
    await git(mainRepo, ['worktree', 'prune']).catch(() => {});
  }
}

export async function discardWorktree(
  worktreePath: string,
  title: string,
  push?: { branch: string; url: string; token?: string | null },
  /** Called after the push and before the worktree is removed (e.g. releaseTaskEnv:
   *  teardownCommands + container removal). A failed push never reaches it, so an
   *  aborted discard keeps the worktree's resources with the worktree. */
  beforeRemove?: () => Promise<void>,
): Promise<void> {
  await commitWip(worktreePath, title);
  // Push BEFORE removal: a failed push aborts the discard so unpushed work
  // never loses its worktree. Callers surface the error to the user/agent.
  if (push) await pushBranch(worktreePath, push.branch, push);
  if (beforeRemove) await beforeRemove();
  await finalizeDone(worktreePath);
}

/** What `branch` changes that the checkout in `dir` does not have: commits and
 *  files, with `full` the lines too. '' when there is nothing. */
export async function branchChanges(dir: string, branch: string, full = false): Promise<string> {
  const range = `${await git(dir, ['merge-base', 'HEAD', branch])}..${branch}`;
  const parts = [
    await git(dir, ['log', '--oneline', '-n', '20', range]),
    await git(dir, ['diff', '--stat', range]),
    ...(full ? [await git(dir, ['diff', range])] : []),
  ];
  return parts.filter(Boolean).join('\n\n');
}
