// The container of a conversation whose agent has "Chats in Docker" on: made at
// its first command, one each, and looked after here until the conversation is
// gone. It sees the conversation's folder and the agent's, and nothing else of
// this computer. Whatever goes wrong makes the command fail, never run here.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { ContainerSetup } from '../../harness/tools/types.js';
import { commandEnv } from '../../harness/tools/builtin/shell-env.js';
import {
  buildImage,
  containerPath,
  containerRunArgs,
  execInContainer,
  fillPrivateDirs,
  isDockerfilePath,
  removeContainer,
  startContainer,
} from '../../lib/docker.js';
import { reachableAgentDir } from '../../harness/agent_dir.js';
import { resolveProjectIdForDir } from '../../lib/project_resolve.js';
import { git as runGit, gitPrivateDirs, projectWorkingDir } from '../../lib/task_git.js';
import { attachmentsDir, listForAgent } from '../../session/store.js';
import { dataDir, loadAgents, loadConfig } from '../../store/json.js';
import type { SessionWorktree } from '../../session/types.js';
import type { AgentConfig, ProjectConfig } from '../../types.js';

const exec = promisify(execFile);

const IDLE_MS = 30 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const CHECK_MS = 5 * 60 * 1000;
/** In the container itself, so that what is installed there outlives a stop. */
const HOME = '/tmp/caretaker-home';
const CHAT = 'caretaker.chat';
const MADE_FROM = 'caretaker.config';
const OWNER = 'caretaker.home';

export const chatContainerName = (sessionId: string) => `caretaker-chat-${sessionId}`;

/** Two caretakers on the same Docker leave each other's alone. */
const owner = () => digest(resolve(dataDir()));
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

const docker = async (...args: string[]): Promise<string> => {
  try {
    return (await exec('docker', args, { env: commandEnv(), maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === 'ENOENT') throw new Error('Docker is not installed on this computer, or not on its PATH.');
    throw new Error(e.stderr?.trim() || e.message);
  }
};

const isInside = (dir: string, outer: string) => {
  const rel = relative(outer, dir);
  return !rel.startsWith('..') && !isAbsolute(rel);
};

/** One thing at a time for each container. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const run = (turns.get(name) ?? Promise.resolve()).then(fn, fn);
  const settled = run.then(
    () => {},
    () => {},
  );
  turns.set(name, settled);
  void settled.then(() => {
    if (turns.get(name) === settled) turns.delete(name);
  });
  return run;
}

/** Turns under way, and when the last one ended. */
const busy = new Map<string, number>();
const lastUsed = new Map<string, number>();
/** Whether there may be containers to look after. */
let watching = true;

export interface ChosenImage {
  /** As the user wrote it. */
  image: string;
  /** The Dockerfile to build it from, and the name the result takes. */
  dockerfile?: string;
  ref: string;
}

/** The project's image, whose tools its code needs, else the agent's. */
export function chooseImage(agent: AgentConfig, dir: string, projects: ProjectConfig[]): ChosenImage | null {
  const project = projects.find((p) => p.id === resolveProjectIdForDir(dir, projects));
  const own = project?.dockerImage?.trim();
  const image = own || agent.chatDocker?.image?.trim();
  if (!image) return null;
  if (!isDockerfilePath(image)) return { image, ref: image };
  const base = own ? projectWorkingDir(project!) : agent.workingDir?.trim();
  if (!base && !isAbsolute(image)) {
    throw new Error(`The Dockerfile "${image}" is relative to the agent's own folder, and the agent has none: give it a folder or write the whole path.`);
  }
  return {
    image,
    dockerfile: resolve(base || '/', image),
    ref: own ? `caretaker-project-${project!.id}:latest` : `caretaker-agent-${agent.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:latest`,
  };
}

/** A folder that holds the user's home or caretaker's data would hand over keys and tokens. */
async function refuseWide(dir: string): Promise<void> {
  const real = (p: string) => realpath(p).catch(() => resolve(p));
  const [wide, ...kept] = await Promise.all([dir, homedir(), dataDir()].map(real));
  if (kept.some((k) => isInside(k!, wide!))) {
    throw new Error(`The folder ${dir} is too wide to be given to a container: it holds your home folder or caretaker's own data. Choose a narrower one.`);
  }
}

/** The mounts of one folder. In a repository the container cannot change what
 *  git would run on the host: the hooks are a copy and the configuration is
 *  read-only. `.git` is a mount too, or it could be moved away and replaced. */
async function folderMounts(dir: string): Promise<{ git: string[]; privateDirs: string[]; readOnly: string[] }> {
  const git = join(dir, '.git');
  if (!(await lstat(git).then((s) => s.isDirectory(), () => false))) return { git: [], privateDirs: [], readOnly: [] };
  const config = join(git, 'config');
  const hasConfig = await lstat(config).then((s) => s.isFile(), () => false);
  return { git: [git], privateDirs: await gitPrivateDirs(git), readOnly: hasConfig ? [config] : [] };
}

/** The same for a worktree, whose repository is elsewhere: what tells git where
 *  that is cannot be changed either. */
async function worktreeMounts(path: string): ReturnType<typeof folderMounts> {
  const [own, common] = (await runGit(path, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])).split('\n') as [string, string];
  const fixed = [join(path, '.git'), join(common, 'config'), join(own, 'commondir'), join(own, 'gitdir'), join(own, 'config.worktree')];
  const there = await Promise.all(fixed.map((p) => lstat(p).then((s) => s.isFile(), () => false)));
  return { git: [common], privateDirs: await gitPrivateDirs(common), readOnly: fixed.filter((_, i) => there[i]) };
}

/** With the paths as the host's Docker sees them: when caretaker is itself in a
 *  container they may be others, and Docker would mount an empty folder. */
async function checkMount(name: string, dir: string): Promise<void> {
  const [entry] = await readdir(dir);
  if (!entry) return;
  const inside = `${containerPath(dir)}/${entry}`.replace(/'/g, `'\\''`);
  const { exitCode } = await execInContainer(name, '/', `[ -e '${inside}' ] || [ -L '${inside}' ]`, 15_000);
  if (exitCode !== 0) {
    throw new Error(`The container does not see what is in ${dir}. If caretaker itself runs in Docker, that folder must have the same path on the host and in caretaker's container.`);
  }
}

/** The checkout a worktree was made from, which its conversation leaves alone. */
export const worktreeOrigin = (worktree: SessionWorktree): Promise<string> =>
  runGit(worktree.from, ['rev-parse', '--show-toplevel']).catch(() => worktree.from);

/** Who the commits made in the container are by. Credentials stay out. */
async function gitIdentity(dir: string): Promise<string> {
  const get = (key: string) =>
    exec('git', ['config', key], { cwd: dir, env: commandEnv() }).then(
      (r) => r.stdout.trim(),
      () => '',
    );
  const [name, email] = await Promise.all([get('user.name'), get('user.email')]);
  const quoted = (v: string) => `"${v.replace(/(["\\])/g, '\\$1')}"`;
  return ['[user]', ...(name ? [`\tname = ${quoted(name)}`] : []), ...(email ? [`\temail = ${quoted(email)}`] : []), ''].join('\n');
}

async function makeReady(name: string, sessionId: string, agent: AgentConfig, workingDir: string, worktree?: SessionWorktree): Promise<void> {
  const dir = resolve(workingDir);
  const root = worktree ? resolve(worktree.path) : dir;
  const chosen = chooseImage(agent, worktree?.from ?? dir, (await loadConfig()).projects ?? []);
  if (!chosen) throw new Error(`No Docker image is set: give one to the agent "${agent.name}" or to the project.`);
  const ownDir = await reachableAgentDir(agent.workingDir, dir, worktree && (await worktreeOrigin(worktree)));
  const own = ownDir && !isInside(ownDir, root) ? ownDir : undefined;
  const dirs = own ? [root, own] : [root];
  for (const d of dirs) await refuseWide(d);

  const network = agent.chatDocker?.network !== false;
  const dockerfile = chosen.dockerfile ? await readFile(chosen.dockerfile, 'utf8') : '';
  const config = digest(JSON.stringify([1, chosen.ref, chosen.dockerfile, dockerfile, dirs, network, ...(root !== dir ? [dir] : [])]));
  const mounts = await Promise.all(dirs.map((d) => (worktree && d === root ? worktreeMounts(d) : folderMounts(d))));
  const privateDirs = mounts.flatMap((m) => m.privateDirs);

  const found = await docker('ps', '-a', '--filter', `name=^/?${name}$`, '--format', `{{.State}} {{.Label "${MADE_FROM}"}}`);
  const [state, madeFrom] = found.split(' ');
  if (state === 'running' && madeFrom === config) return;
  const again = !!found && madeFrom === config;
  try {
    if (again) {
      await startContainer(name);
    } else {
      if (found) await removeContainer(name);
      if (chosen.dockerfile) await buildImage(chosen.dockerfile, dirname(chosen.dockerfile), chosen.ref);
      const attachments = attachmentsDir(sessionId);
      await mkdir(attachments, { recursive: true });
      const readOnly = [attachments, ...mounts.flatMap((m) => m.readOnly)];
      await docker(
        ...containerRunArgs(
          name,
          chosen.ref,
          root,
          dir,
          process.getuid?.(),
          process.getgid?.(),
          [...(own ? [own] : []), ...mounts.flatMap((m) => m.git)],
          privateDirs,
          [
            '--init',
            ...readOnly.flatMap((p) => ['-v', `${p}:${containerPath(p)}:ro`]),
            ...(network ? [] : ['--network', 'none']),
            '-e', `HOME=${HOME}`,
            '--label', `${CHAT}=${agent.id}/${sessionId}`,
            '--label', `${OWNER}=${owner()}`,
            '--label', `${MADE_FROM}=${config}`,
          ],
        ),
      );
    }
    for (const d of dirs) await checkMount(name, d);
    await fillPrivateDirs(name, privateDirs);
    if (!again) {
      const identity = Buffer.from(await gitIdentity(dir)).toString('base64');
      const made = await execInContainer(name, '/', `mkdir -p "$HOME" && echo ${identity} | base64 -d > "$HOME/.gitconfig"`, 15_000);
      if (made.exitCode !== 0) throw new Error(`The container cannot run commands: ${made.output.trim()}`);
    }
  } catch (err) {
    // Half made, the next command would take it for good.
    await removeContainer(name);
    throw err;
  }
}

/** For one turn of a conversation, or null when its agent works on the host.
 *  `release` when the turn is over. */
export async function chatContainer(
  agent: AgentConfig,
  sessionId: string,
  workingDir: string,
  /** A function where it may change during the turn. */
  where?: SessionWorktree | (() => SessionWorktree | undefined),
): Promise<{ name: string; setup: ContainerSetup; release: () => void } | null> {
  if (!agent.chatDocker?.enabled) return null;
  const name = chatContainerName(sessionId);
  const worktree = () => (typeof where === 'function' ? where() : where);
  let image = '';
  try {
    image = chooseImage(agent, worktree()?.from ?? resolve(workingDir), (await loadConfig()).projects ?? [])?.image ?? '';
  } catch {
    // Said by the first command.
  }
  busy.set(name, (busy.get(name) ?? 0) + 1);
  return {
    name,
    setup: {
      prepare: (dir) => {
        watching = true;
        return inTurn(name, () => makeReady(name, sessionId, agent, dir, worktree()));
      },
      note: [
        `your commands run in a Docker container of this conversation${image ? ` (image ${image})` : ''}, not on the user's computer.`,
        'It shares with the computer only working_dir and agent_dir, at the same paths; your file tools work on the computer, in those folders.',
        'A server you start there cannot be opened from the user\'s browser.',
        ...(agent.chatDocker.network === false ? ['It has no network.'] : []),
        'In a repository, git cannot save settings or reach a remote that asks for a login.',
      ].join(' '),
    },
    release: () => {
      const left = (busy.get(name) ?? 1) - 1;
      if (left > 0) busy.set(name, left);
      else busy.delete(name);
      lastUsed.set(name, Date.now());
    },
  };
}

/** With its conversation deleted or archived. Never throws. */
export async function removeChatContainer(sessionId: string): Promise<void> {
  const name = chatContainerName(sessionId);
  if (!watching) return;
  lastUsed.delete(name);
  await inTurn(name, () => removeContainer(name));
}

/** Stops the ones nobody uses and removes the ones that are of no more use. */
export async function checkChatContainers(now = Date.now()): Promise<void> {
  if (!watching) return;
  const listed = await docker('ps', '-a', '--filter', `label=${OWNER}=${owner()}`, '--format', `{{.Names}}\t{{.State}}\t{{.Label "${CHAT}"}}`);
  const all = listed.split('\n').filter(Boolean).map((line) => line.split('\t') as [string, string, string]);
  watching = all.length > 0 || busy.size > 0;
  if (all.length === 0) return;
  const chats = new Set<string>();
  for (const agent of await loadAgents()) {
    for (const { meta } of await listForAgent(agent.id)) chats.add(`${agent.id}/${meta.id}`);
  }
  for (const [name, state, chat] of all) {
    await inTurn(name, async () => {
      if (busy.has(name)) return;
      if (!chats.has(chat)) {
        await removeContainer(name);
      } else if (state === 'running') {
        // After a restart of caretaker the count begins again.
        if (!lastUsed.has(name)) lastUsed.set(name, now);
        if (now - lastUsed.get(name)! >= IDLE_MS) await docker('stop', '-t', '2', name);
      } else {
        const ended = Date.parse(await docker('inspect', '-f', '{{.State.FinishedAt}}', name));
        if (now - ended >= KEEP_MS) await removeContainer(name);
      }
    }).catch((err) => console.warn(`[web] container ${name} left as it is:`, err instanceof Error ? err.message : err));
  }
}

let timer: NodeJS.Timeout | undefined;

export function startChatContainers(): void {
  stopChatContainers();
  const check = () => void checkChatContainers().catch(() => {
    // No Docker here, or it is off: nothing to look after until a chat needs it.
  });
  check();
  timer = setInterval(check, CHECK_MS);
  timer.unref();
}

export function stopChatContainers(): void {
  clearInterval(timer);
}
