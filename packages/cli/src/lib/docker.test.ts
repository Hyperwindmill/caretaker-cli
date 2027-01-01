import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containerName, containerRunArgs, containerExecArgs, isDockerfilePath, containerPath, isContainerName } from './docker.js';

test('containerName is deterministic', () => {
  assert.equal(containerName('3-42'), 'caretaker-task-3-42');
});

test('containerRunArgs: --entrypoint sleep keep-alive overrides the image entrypoint', () => {
  const args = containerRunArgs('c1', 'node:22', '/wt', '/wt/app', 1000, 1000);
  assert.deepEqual(args, [
    'run', '-d',
    // Override the image ENTRYPOINT so the keep-alive always runs: an image
    // whose entrypoint boots services (apache/supervisord) and never `exec "$@"`s
    // would otherwise ignore the CMD and let the container die under us.
    '--entrypoint', 'sleep',
    '--user', '1000:1000',
    '-v', '/wt:/wt',
    '-w', '/wt/app',
    '--name', 'c1',
    'node:22',
    'infinity',
  ]);
});

test('containerRunArgs: omits --user when uid/gid undefined', () => {
  const args = containerRunArgs('c1', 'node:22', '/wt', '/wt', undefined, undefined);
  assert.equal(args.includes('--user'), false);
});

test('containerRunArgs: adds identical-path -v for each extra mount (git common dir)', () => {
  const args = containerRunArgs('c1', 'node:22', '/wt', '/wt/app', 1000, 1000, ['/repo/.git']);
  // primary mount + extra mount, both identical-path
  const vFlags = args.reduce<string[]>((acc, a, i) => (a === '-v' ? [...acc, args[i + 1]!] : acc), []);
  assert.deepEqual(vFlags, ['/wt:/wt', '/repo/.git:/repo/.git']);
});

test('containerExecArgs wraps in sh -lc', () => {
  assert.deepEqual(containerExecArgs('c1', '/wt/app', 'ls -a'), [
    'exec', '-w', '/wt/app', 'c1', 'sh', '-lc', 'ls -a',
  ]);
});

test('a Windows host path has a POSIX place in the container', () => {
  assert.equal(containerPath('/wt/app'), '/wt/app');
  assert.equal(containerPath('C:\\Users\\me\\wt\\'), '/c/Users/me/wt');
  assert.equal(containerPath('d:/work/app'), '/d/work/app');
  assert.deepEqual(containerExecArgs('c1', 'C:\\wt\\app', 'ls'), ['exec', '-w', '/c/wt/app', 'c1', 'sh', '-lc', 'ls']);
  const run = containerRunArgs('c1', 'img', 'C:\\wt', 'C:\\wt\\app', undefined, undefined, ['C:\\repo\\.git']);
  assert.ok(run.includes('C:\\wt:/c/wt'));
  assert.ok(run.includes('C:\\repo\\.git:/c/repo/.git'));
  assert.equal(run[run.indexOf('-w') + 1], '/c/wt/app');
  assert.ok(dockerDevAllowlist('C:\\wt\\app').includes('Edit(//c/wt/app/**)'));
  assert.match((dockerClaudeSettings('c1', 'C:\\wt\\my app', 'C:\\tmp\\h.mjs') as any).hooks.PreToolUse[0].hooks[0].command, /^node "C:\\tmp\\h.mjs" c1 "\/c\/wt\/my app"$/);
});

test('a container name is what docker accepts, nothing a shell would read', () => {
  assert.equal(isContainerName('caretaker-task-web_1.a'), true);
  for (const bad of ['', '-x', 'a b', 'a;rm', 'a$(x)', 'a/b']) assert.equal(isContainerName(bad), false);
});

test('isDockerfilePath: paths (. / \\) vs pullable image refs', () => {
  assert.equal(isDockerfilePath('./Dockerfile'), true);
  assert.equal(isDockerfilePath('../docker/Dockerfile'), true);
  assert.equal(isDockerfilePath('/abs/Dockerfile'), true);
  assert.equal(isDockerfilePath('.docker/Dockerfile'), true);
  assert.equal(isDockerfilePath('\\win\\Dockerfile'), true);
  assert.equal(isDockerfilePath('node:24'), false);
  assert.equal(isDockerfilePath('pnpm/pnpm'), false);
  assert.equal(isDockerfilePath('ghcr.io/org/img:tag'), false);
});

import { DOCKER_BASH_HOOK_SCRIPT, dockerClaudeSettings, dockerDevAllowlist } from './docker.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('dockerClaudeSettings registers a PreToolUse Bash hook', () => {
  const s = dockerClaudeSettings('c1', '/wt/app', '/tmp/h.mjs') as any;
  const entry = s.hooks.PreToolUse[0];
  assert.equal(entry.matcher, 'Bash');
  assert.equal(entry.hooks[0].type, 'command');
  assert.equal(entry.hooks[0].command, 'node "/tmp/h.mjs" c1 "/wt/app"');
});

test('dockerDevAllowlist confines writers to workdir with absolute (//) rule prefix', () => {
  const a = dockerDevAllowlist('/wt/app');
  assert.ok(a.includes('Bash'));
  assert.ok(a.includes('mcp__task'));
  // Claude Code rule syntax: `//abs` = absolute. A single slash would be read as
  // project-relative and match nothing → manual mode denies everything.
  assert.ok(a.includes('Read(//wt/app/**)'));
  assert.ok(a.includes('Edit(//wt/app/**)'));
  assert.ok(a.includes('Write(//wt/app/**)'));
  assert.ok(a.includes('MultiEdit(//wt/app/**)'));
});

test('DOCKER_BASH_HOOK_SCRIPT wraps stdin command in docker exec (base64 round-trip)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'docker-hook-test-'));
  const script = join(dir, 'hook.mjs');
  writeFileSync(script, DOCKER_BASH_HOOK_SCRIPT);
  const payload = JSON.stringify({ tool_input: { command: 'echo "hi there" && ls' } });
  const out = execFileSync('node', [script, 'c1', '/wt/app'], { input: payload }).toString();
  const parsed = JSON.parse(out);
  const wrapped = parsed.hookSpecificOutput.updatedInput.command;
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.ok(wrapped.startsWith('docker exec -w "/wt/app" c1 sh -lc '));
  // the base64 payload decodes back to the original command
  const b64 = wrapped.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/)![1];
  assert.equal(Buffer.from(b64, 'base64').toString('utf8'), 'echo "hi there" && ls');
});


test('a private directory is mounted read-only aside, with a writable one in its place', () => {
  const args = containerRunArgs('c1', 'node:22', '/wt', '/wt', 1, 1, ['/repo/.git'], ['/repo/.git/hooks']);
  const at = args.indexOf('--tmpfs');
  assert.deepEqual(args.slice(at - 2, at + 2), ['-v', '/repo/.git/hooks:/run/caretaker/private-0:ro', '--tmpfs', '/repo/.git/hooks:exec,mode=1777']);
});

test('a tag goes in the environment of the command, from the Bash hook too', () => {
  assert.deepEqual(containerExecArgs('c1', '/wt', 'ls', 't1'), ['exec', '-w', '/wt', '-e', 'CARETAKER_EXEC=t1', 'c1', 'sh', '-lc', 'ls']);
  const s = dockerClaudeSettings('c1', '/wt', '/tmp/h.mjs', 't1') as any;
  assert.equal(s.hooks.PreToolUse[0].hooks[0].command, 'node "/tmp/h.mjs" c1 "/wt" t1');
  const dir = mkdtempSync(join(tmpdir(), 'docker-hook-tag-'));
  writeFileSync(join(dir, 'h.mjs'), DOCKER_BASH_HOOK_SCRIPT);
  const out = execFileSync('node', [join(dir, 'h.mjs'), 'c1', '/wt', 't1'], { input: '{"tool_input":{"command":"ls"}}', encoding: 'utf8' });
  assert.match(JSON.parse(out).hookSpecificOutput.updatedInput.command, /docker exec -w "\/wt" -e CARETAKER_EXEC=t1 c1 sh -lc /);
});
