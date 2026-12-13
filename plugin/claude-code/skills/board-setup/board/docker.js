// A task's container, as in Caretaker: the app creates it, runs the project's commands in it and
// removes it; the agent only ever reaches it through `docker exec`. Installed app only. Names and
// arguments are in rules.js; this module runs `docker` through platform.js.
import { app } from './state.js';
import { run } from './platform.js';
import { str, containerName, dockerRunArgs, dockerExecArgs, dockerImage, dockerfilePlan, dockerBuildArgs } from './rules.js';

const DOCKER_MS = 60000; // inspect, start, rm
const RUN_MS = 600000; // `docker run` may pull the image first
const BUILD_MS = 1800000; // `docker build`: cached after the first time

const state = async (name) => {
  const r = await run('docker', ['inspect', '-f', '{{.State.Running}}', name], { timeout: DOCKER_MS });
  return r.code !== 0 ? 'absent' : r.output.trim() === 'true' ? 'running' : 'stopped';
};
// "uid:gid" of the owner, so what the container writes in the worktree stays theirs. None on Windows.
let user = null;
async function owner() {
  if (user !== null || app.platform === 'win32') return user || '';
  const [u, g] = await Promise.all([run('id', ['-u']), run('id', ['-g'])]);
  const pair = `${u.output.trim()}:${g.output.trim()}`;
  user = /^\d+:\d+$/.test(pair) ? pair : '';
  return user;
}

// The task's container, running: reused when it is, made again when it stopped or is gone.
// Throws with docker's own words (no docker, no image, a name taken by something else).
// A project whose image is a Dockerfile has it built first (only when the container is made, so
// a change to the Dockerfile reaches the next task, or this one after its container is gone).
export async function ensureContainer(task, project, worktree, gitDir, dir) {
  const name = containerName(task.id);
  const now = await state(name);
  if (now === 'running') return name;
  if (now === 'stopped') await removeContainer(name);
  let image = dockerImage(project);
  const plan = dockerfilePlan(task.projectId, project);
  if (plan) {
    const b = await run('docker', dockerBuildArgs(plan), { timeout: BUILD_MS });
    if (b.code !== 0) throw new Error(`The project's image could not be built from ${plan.file}${b.code === null ? ' (timed out)' : ''}: ${b.output.trim().slice(-600)}`);
    image = plan.tag;
  }
  const r = await run('docker', dockerRunArgs({ name, image, worktree, gitDir, dir, user: await owner() }), { timeout: RUN_MS });
  if (r.code !== 0) throw new Error(`The task's container could not be started${r.code === null ? ' (timed out)' : ''}: ${r.output.trim().slice(-600)}`);
  return name;
}
// One shell line in the container. { code, output }, code null on timeout; never throws.
export const execIn = (name, dir, command, timeout) => run('docker', dockerExecArgs(name, dir, command), { timeout });
// Before teardown: a container that sits stopped (after a restart of the computer, say) is started
// again, with its mounts. Returns why it could not be, or ''.
export async function reviveContainer(name) {
  const now = await state(name);
  if (now === 'running') return '';
  if (now === 'absent') return 'it is gone';
  const r = await run('docker', ['start', name], { timeout: DOCKER_MS });
  return r.code === 0 ? '' : r.output.trim().slice(-300) || 'docker start failed';
}
// Never throws.
export const removeContainer = (name) => (str(name) ? run('docker', ['rm', '-f', name], { timeout: DOCKER_MS }) : Promise.resolve());
