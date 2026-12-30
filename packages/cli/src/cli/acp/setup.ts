// `caretaker acp --setup`: what an ACP client runs in a terminal when caretaker
// has no agent to talk to yet (the "terminal" method in agent.ts's authMethods).
// It opens the web GUI on the settings, on a free port of its own and with none
// of the background work of `caretaker web`: another caretaker may be running.

import { createServer, type AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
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
  /** Where Enter ends the setup; unset when nobody types there. */
  input?: NodeJS.ReadStream;
  signal?: AbortSignal;
  log?: (msg: string) => void;
  open?: (url: string) => void;
  pollMs?: number;
}

/** Ends when the user presses Done in the page or Enter, or closes the page with
 *  an agent ready. Resolves to whether there is an agent to talk to. */
export async function runSetup({
  input,
  signal,
  log = console.error,
  open = openUrl,
  pollMs = 1000,
}: SetupOptions = {}): Promise<boolean> {
  const { startServer } = await import('../web/server.js');
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));

  const port = await freePort();
  const server = await startServer(port, '127.0.0.1', {}, [], { onDone: finish });
  const url = `http://127.0.0.1:${port}/?setup`;
  log('\nCaretaker needs a provider and an agent before it can chat in your editor.');
  log(`Set them up in the browser. If it did not open, go to:\n\n  ${url}\n`);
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

  const lines = input && createInterface({ input });
  lines?.on('line', async () => {
    if (await firstUsableAgent()) finish();
    else log('There is no agent with a provider yet. Create one in the browser, or press Ctrl+C to stop.');
  });
  if (signal?.aborted) finish();
  signal?.addEventListener('abort', finish, { once: true });

  try {
    await finished;
  } finally {
    clearInterval(poll);
    lines?.close();
    server.close();
  }
  return (await firstUsableAgent()) !== undefined;
}
