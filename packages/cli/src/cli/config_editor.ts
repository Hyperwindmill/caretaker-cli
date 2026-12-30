// `caretaker config zed` and `caretaker config jetbrains` — register `caretaker
// acp` as an agent in the editor's settings. Neither editor has a command for
// it, so this edits the file: one entry is inserted under `agent_servers`, and
// everything else in it, comments included, stays as it is.

import { access, mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser';
import { atomicWriteFile } from './web/scheduler/telegram_window.js';

/** Where Zed keeps its settings (`config_dir` in its `paths` crate). */
export function zedConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): string {
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Zed');
  if (platform === 'darwin') return path.join(home, '.config', 'zed');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'zed');
}

async function onPath(name: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  for (const dir of (env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    if (await access(path.join(dir, name)).then(() => true, () => false)) return true;
  }
  return false;
}

/** The entry that starts the caretaker now running. An installed one goes by
 *  name, which survives updates. A checkout goes by path (the `caretaker` on
 *  PATH, if any, is another one), and so does Windows, where the name is a script. */
export async function zedAgentEntry(
  script: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<Record<string, unknown>> {
  const real = await realpath(script).catch(() => script);
  const installed = real.split(path.sep).includes('node_modules');
  const byName = platform !== 'win32' && installed && (await onPath('caretaker', env));
  return { type: 'custom', ...(byName ? { command: 'caretaker', args: ['acp'], ...homeEnv(env) } : agentEntryByPath(script, env)) };
}

const homeEnv = (env: NodeJS.ProcessEnv) =>
  env.CARETAKER_HOME ? { env: { CARETAKER_HOME: path.resolve(env.CARETAKER_HOME) } } : {};

/** The entry with full paths, Node's included. JetBrains asks for the full path
 *  of the command; `caretaker` itself is a script that looks `node` up on PATH,
 *  and an IDE opened from the desktop may not have a version manager's there. */
export function agentEntryByPath(script: string, env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  return { command: process.execPath, args: [path.resolve(script), 'acp'], ...homeEnv(env) };
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The settings with the entry added; `'present'` when there is one already,
 *  `'unreadable'` when the file is not what the editor would accept. */
export function addAgent(text: string, entry: Record<string, unknown>): string | 'present' | 'unreadable' {
  if (text.trim()) {
    const errors: ParseError[] = [];
    const settings: unknown = parse(text, errors, { allowTrailingComma: true });
    // A file of comments only is empty settings, but there is nothing to insert into.
    if (errors.length > 0 || !isObject(settings)) return 'unreadable';
    const servers = settings.agent_servers;
    if (servers !== undefined && !isObject(servers)) return 'unreadable';
    if (servers?.caretaker !== undefined) return 'present';
  }
  const edits = modify(text, ['agent_servers', 'caretaker'], entry, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n', insertFinalNewline: true },
    // First, because after the last setting it would steal that line's comment.
    getInsertionIndex: () => 0,
  });
  return applyEdits(text, edits);
}

export async function configureZed(
  dir = zedConfigDir(),
  script = process.argv[1] ?? '',
  log: (msg: string) => void = console.log,
): Promise<number> {
  const known = await stat(dir).then((s) => s.isDirectory(), () => false);
  if (!known) {
    log(`✗ Zed's settings folder was not found (${dir}).`);
    log('  Install Zed (https://zed.dev) and open it once, then run this again.');
    return 1;
  }

  const file = path.join(dir, 'settings.json');
  return register(file, await zedAgentEntry(script), 'Zed', 'In Zed, open the agent panel and start a new caretaker thread.', log);
}

/** All JetBrains IDEs read `~/.jetbrains/acp.json`, on every system. The IDE
 *  makes it only at the first "Add Custom Agent", so it may not exist yet. */
export async function configureJetBrains(
  dir = path.join(homedir(), '.jetbrains'),
  script = process.argv[1] ?? '',
  log: (msg: string) => void = console.log,
): Promise<number> {
  await mkdir(dir, { recursive: true });
  const next = 'In the IDE, open AI Chat and choose caretaker from the list of agents. If it is not there, restart the IDE.';
  return register(path.join(dir, 'acp.json'), agentEntryByPath(script), 'JetBrains', next, log);
}

async function register(
  file: string,
  entry: Record<string, unknown>,
  editor: string,
  nextStep: string,
  log: (msg: string) => void,
): Promise<number> {
  let text = '';
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const next = addAgent(text, entry);
  if (next === 'present') {
    log(`✓ caretaker is already an agent in the ${editor} settings (${file}). Nothing to do.`);
    return 0;
  }
  if (next === 'unreadable') {
    log(`✗ ${file} could not be read as ${editor} settings, so it was left alone. Add this to it by hand:`);
    log(JSON.stringify({ agent_servers: { caretaker: entry } }, null, 2));
    return 1;
  }
  // Through a link (dotfiles kept elsewhere), not over it.
  await atomicWriteFile(await realpath(file).catch(() => file), next);
  log(`✓ Added caretaker to the ${editor} settings (${file}).`);
  log(`  ${nextStep}`);
  return 0;
}
