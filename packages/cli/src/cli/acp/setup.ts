// `caretaker acp --setup`: what an ACP client runs in a terminal when caretaker
// has no agent to talk to yet (the "terminal" method in agent.ts's authMethods).
// It opens the web GUI on the settings, on a free port of its own and with none
// of the background work of `caretaker web`: another caretaker may be running.
// With no browser to open it uses the TUI instead, which the terminal can also
// ask for, since the check below can be wrong.

import { createServer, type AddressInfo } from 'node:net';
import { openUrl } from '../../lib/open_url.js';
import { loadAgents, loadConfig } from '../../store/json.js';
import type { AgentConfig } from '../../types.js';

/** How long the page may be gone (a reload) before it counts as closed. */
const CLOSED_AFTER_MS = 5000;

/** The first agent whose provider exists: what a conversation can start with. */
export async function firstUsableAgent(): Promise<AgentConfig | undefined> {
  const [agents, config] = await Promise.all([loadAgents(), loadConfig()]);
  return agents.find((a) => config.providers.some((p) => p.name === a.provider));
}

/** Whether a browser opened from here would show up in front of the user.
 *  `BROWSER` is set by remote sessions that forward it (VS Code's, for one). */
export function canOpenBrowser(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (env.BROWSER) return true;
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return false;
  if (platform === 'darwin' || platform === 'win32') return true;
  return !!(env.DISPLAY || env.WAYLAND_DISPLAY);
}

/** The TUI's menu, until the user leaves it. */
async function setupInTerminal(): Promise<void> {
  const [{ render }, { createElement }, { default: App }] = await Promise.all([
    import('ink'),
    import('react'),
    import('../../tui/app.js'),
  ]);
  await render(createElement(App, { setup: true })).waitUntilExit();
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

export interface SetupOptions {
  /** Where Enter ends the setup; unset when nobody types there. The TUI needs
   *  it to be a terminal. */
  input?: NodeJS.ReadStream;
  signal?: AbortSignal;
  log?: (msg: string) => void;
  open?: (url: string) => void;
  hasBrowser?: boolean;
  tui?: () => Promise<void>;
  pollMs?: number;
}

/** Ends when the user presses Done in the page or Enter, closes the page with an
 *  agent ready, or leaves the TUI. Resolves to whether there is an agent to talk to. */
export async function runSetup({
  input,
  signal,
  log = console.error,
  open = openUrl,
  hasBrowser = canOpenBrowser(),
  tui = setupInTerminal,
  pollMs = 1000,
}: SetupOptions = {}): Promise<boolean> {
  const ready = async () => (await firstUsableAgent()) !== undefined;
  const isTerminal = input?.isTTY === true;
  if (isTerminal && !hasBrowser) {
    await tui();
    return ready();
  }

  const { startServer } = await import('../web/server.js');
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));

  const port = await freePort();
  const server = await startServer(port, '127.0.0.1', {}, [], { onDone: finish });
  const url = `http://127.0.0.1:${port}/?setup`;
  log('\nCaretaker needs a provider and an agent before it can chat in your editor.');
  log(`Set them up in the browser. If it did not open, go to:\n\n  ${url}\n`);
  if (isTerminal) log('To set them up here in the terminal instead, type t and press Enter.\n');
  open(url);

  let announced = '';
  let lastSeen = 0;
  const poll = setInterval(async () => {
    const agent = await firstUsableAgent().catch(() => undefined);
    if (agent && agent.name !== announced) {
      announced = agent.name;
      const how = input ? 'Press Done in the browser, or Enter here,' : 'Press Done in the browser';
      log(`✓ Agent "${agent.name}" is ready. ${how} to go back to your editor.`);
    }
    if (server.connections() > 0) lastSeen = Date.now();
    else if (agent && lastSeen && Date.now() - lastSeen > CLOSED_AFTER_MS) finish();
  }, pollMs);

  let toTerminal = false;
  const onLine = async (line: string) => {
    if (isTerminal && line.trim().toLowerCase() === 't') {
      toTerminal = true;
      finish();
    } else if (await ready()) finish();
    else log('There is no agent with a provider yet. Create one in the browser, or press Ctrl+C to stop.');
  };
  // Not readline: closing it pauses stdin, and the TUI would then read nothing.
  let typed = '';
  const onReadable = () => {
    for (let chunk; (chunk = input!.read()) !== null; ) typed += chunk;
    const lines = typed.split(/\r?\n/);
    typed = lines.pop()!;
    for (const line of lines) void onLine(line);
  };
  input?.on('readable', onReadable);
  if (signal?.aborted) finish();
  signal?.addEventListener('abort', finish, { once: true });

  try {
    await finished;
  } finally {
    clearInterval(poll);
    input?.off('readable', onReadable);
    server.close();
  }
  if (toTerminal) await tui();
  return ready();
}
