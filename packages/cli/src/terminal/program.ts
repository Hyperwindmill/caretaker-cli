// What runs in a terminal besides its shell.

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { commandEnv } from '../harness/tools/builtin/shell-env.js';

const exec = promisify(execFile);

/** Its name, null when the shell waits for a command, undefined when it cannot
 *  be known. */
export type Running = string | null | undefined;

/** After the name, which may hold spaces and parentheses: state ppid pgrp session tty tpgid. */
const foreground = (stat: string): string | undefined => stat.slice(stat.lastIndexOf(')') + 2).split(' ')[5];

/** `title`: what the module that holds the terminal says runs in it. */
export async function runningOnHost(pid: number, shell: string, title: string): Promise<Running> {
  if (process.platform === 'linux') {
    const group = foreground(await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => ''));
    if (!group || Number(group) <= 0) return undefined;
    if (Number(group) === pid) return null;
    return (await readFile(`/proc/${group}/comm`, 'utf8').catch(() => '')).trim() || null;
  }
  if (process.platform === 'darwin') return !title || title.replace(/^-/, '') === shell ? null : title;
  return undefined;
}

// The shell is the session's first process that has the tag in its environment.
const SCRIPT = `for p in /proc/[0-9]*; do
  tr '\\0' '\\n' < "$p/environ" 2>/dev/null | grep -qx "CARETAKER_EXEC=$1" || continue
  s=$(cat "$p/stat" 2>/dev/null) || continue
  set -- "$1" \${s##*) }
  [ "\${p#/proc/}" = "$5" ] || continue
  [ "$5" = "$7" ] && exit 0
  [ "$7" -gt 0 ] && cat "/proc/$7/comm"
  exit 0
done
exit 3`;

export async function runningInContainer(name: string, tag: string): Promise<Running> {
  const done = exec('docker', ['exec', name, 'sh', '-c', SCRIPT, 'sh', tag], { env: commandEnv(), timeout: 10_000 });
  return done.then(({ stdout }) => stdout.trim() || null, () => undefined);
}
