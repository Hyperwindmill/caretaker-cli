#!/usr/bin/env node
// Process entrypoint: boot side-effects (plugin refresh, model-limits
// fetch, MCP shutdown hooks) + dispatch to the CLI layer in src/cli/.
// Subcommand routing lives in src/cli/index.ts; this file stays thin.

import { refreshSourcesOnStart } from './plugins/refresh_on_start.js';
import { closeAll as closeAllMcp } from './mcp/client.js';
import { initModelLimits } from './harness/model_limits.js';
import { probeShellEnv } from './harness/tools/builtin/shell-env.js';
import { runCli } from './cli/index.js';

// The `mcp` subcommand serves JSON-RPC over stdout — it must stay pristine
// (no banner, no log lines) and needs none of these boot side-effects, which
// also spawn child processes / network fetches. Skip them for that path.
const isMcpStdio = process.argv[2] === 'mcp';

// `acp` is JSON-RPC over stdout too, but it runs agents, so it needs the boot
// work below: whatever that (or a tool) prints goes to stderr instead.
if (process.argv[2] === 'acp') {
  console.log = console.error;
  console.info = console.error;
  console.debug = console.error;
}

if (!isMcpStdio) {
  // Fire refresh-on-start in the background — startup must not block on a
  // slow git fetch. The next agent run reads plugins.json fresh so it picks
  // up newly-discovered plugins automatically.
  void refreshSourcesOnStart().catch((err) => {
    console.error('[boot] refresh-on-start failed:', err);
  });

  // Probe the interactive shell environment on Linux to capture PATH and
  // version manager variables (NVM, volta, fnm, etc.) that .bashrc sets.
  // This runs in the background and the result is cached for bash tool use.
  void probeShellEnv().catch((err) => {
    console.error('[boot] shell-env probe failed:', err);
  });

  // Populate the model-context registry from models.dev in the background.
  // Degrades gracefully (percent stays null) until the first fetch lands.
  initModelLimits();
}

// Tear pooled MCP connections down on shutdown so child stdio processes are
// not orphaned and HTTP sessions get a chance to send DELETE. Best-effort:
// SIGINT/SIGTERM may not yield enough time for the close handshake.
const shutdownMcp = async (): Promise<void> => {
  try {
    await closeAllMcp();
  } catch {
    /* swallow — we are exiting regardless */
  }
};
process.on('exit', () => {
  // exit is sync — fire-and-forget; close handlers may not complete.
  void shutdownMcp();
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await shutdownMcp();
    process.exit(0);
  });
}

await runCli(process.argv);
