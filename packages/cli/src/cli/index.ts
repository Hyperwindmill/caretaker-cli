// CLI entry: dispatch based on argv.
//   `caretaker`                   → render the Ink TUI (default)
//   `caretaker run [prompt...]`   → headless one-shot via the harness
//   `caretaker --help|-h`         → commander's help
//   `caretaker --version|-v`      → prints the CLI version (from package.json)
//
// More subcommands (web, exec, session, agent, plugin, …) plug in
// alongside `run` via `program.command(…)`.

import { Command } from 'commander';
import { createElement } from 'react';
import { render } from 'ink';
import App from '../tui/app.js';
import { runCommand, readStdin, type OutputFormat } from './run.js';
import { cliVersion } from '../lib/version.js';

export async function runCli(argv: string[]): Promise<void> {
  // No subcommand and no flags → TUI. Anything else flows through commander
  // so `--help`, `--version|-v` and unknown-command diagnostics behave normally.
  if (argv.length <= 2) {
    // Wait for Ink to unmount (ESC / Quit call useApp().exit()), then force the
    // process down. Without this the event loop stays alive on background boot
    // handles (MCP pool, model-limits fetch, refresh-on-start) and the TUI
    // appears frozen after exit until the user hits Ctrl+C.
    const { waitUntilExit } = render(createElement(App));
    await waitUntilExit();
    process.exit(0);
  }

  const program = new Command();
  program
    .name('caretaker')
    .description('Caretaker — TUI agent harness with subcommands for scripting.')
    .version(cliVersion(), '-v, --version', 'output the CLI version and exit');

  program
    .command('run [prompt...]')
    .description('Run an agent headlessly with a one-shot prompt.')
    .option('-a, --agent <name>', 'agent to run (auto-picks when exactly one exists)')
    .option('-t, --tools <list>', "comma-separated tool names, overriding the agent's allowedTools")
    .option(
      '-o, --output <format>',
      'output format: plain (streaming text) or json (final blob)',
      'plain',
    )
    .option('-d, --dir <path>', "working directory of this run, instead of the agent's own")
    .option('--read-only', 'the agent may read and search but not write or run commands')
    .option('--sdd', 'with --read-only: the agent may still write Markdown files (specs), nothing else')
    .option('--unattended', 'nobody answers prompts: external-runner agents approve their own tool calls')
    .option(
      '--docker-container <name>',
      'run shell commands inside this running container, which must mount the working directory at the same path',
    )
    .addHelpText('after', '\nPass - as the prompt to read it from standard input.')
    .action(
      async (
        promptParts: string[] | undefined,
        opts: {
          agent?: string;
          tools?: string;
          output?: OutputFormat;
          dir?: string;
          readOnly?: boolean;
          sdd?: boolean;
          unattended?: boolean;
          dockerContainer?: string;
        },
      ) => {
        let prompt = (promptParts ?? []).join(' ').trim();
        if (prompt === '-') prompt = (await readStdin()).trim();
        const code = await runCommand(prompt, opts);
        process.exit(code);
      },
    );

  program
    .command('web')
    .description('Launch the Caretaker web server local-first GUI.')
    .option('-p, --port <number>', 'Port to listen on', '3000')
    .option('-h, --host <string>', 'Host to bind to', '127.0.0.1')
    .option('--api-port <number>', 'Port of the token-authenticated API listener (overrides the one saved in the settings)')
    .option('--api-host <string>', 'Host the API listener binds to (default: same as --host)')
    .option('--allowed-host <names...>', 'Extra host names the web GUI may be opened from (only for a public name over plain http, or a proxy that hides it; also CARETAKER_ALLOWED_HOSTS)')
    .action(async (opts: { port: string; host: string; apiPort?: string; apiHost?: string; allowedHost?: string[] }) => {
      const { startServer } = await import('./web/server.js');
      const { parsePort } = await import('./web/api_access.js');
      const { parseAllowedHosts } = await import('./web/origin_guard.js');
      const apiPort = opts.apiPort === undefined ? undefined : parsePort(opts.apiPort);
      if (apiPort === null) {
        console.error(`Invalid --api-port "${opts.apiPort}".`);
        process.exit(1);
      }
      await startServer(parseInt(opts.port, 10), opts.host, { port: apiPort, host: opts.apiHost }, parseAllowedHosts(opts.allowedHost));
    });

  program
    .command('orchestrator-demo')
    .description('Launch an in-memory demo orchestrator implementing protocol v1.')
    .requiredOption('--token <token>', 'Bearer token required for all orchestrator routes')
    .option('-p, --port <number>', 'Port to listen on', '4000')
    .option('-h, --host <string>', 'Host to bind to', '127.0.0.1')
    .option('-n, --name <name>', 'Display name returned by /health and /register')
    .action(async (opts: { token: string; port: string; host: string; name?: string }) => {
      const { startDemoOrchestrator } = await import('./orchestrator_demo.js');
      startDemoOrchestrator({
        port: parseInt(opts.port, 10),
        host: opts.host,
        token: opts.token,
        name: opts.name,
      });
    });

  program
    .command('mcp')
    .description('Serve the caretaker task/project tools over stdio for an external MCP client.')
    .action(async () => {
      const { startMcpStdioServer } = await import('./mcp.js');
      await startMcpStdioServer();
    });

  program
    .command('acp')
    .description('Serve the caretaker agents over stdio to an ACP client, such as the Zed editor.')
    .option('-a, --agent <name>', 'agent new conversations start with (default: the first one)')
    .option('--setup', 'configure a provider and an agent, in the browser or in the terminal without one, then exit (what editors run when there is none)')
    .action(async (opts: { agent?: string; setup?: boolean }) => {
      if (opts.setup) {
        const { runSetup } = await import('./acp/setup.js');
        process.exit((await runSetup({ input: process.stdin })) ? 0 : 1);
      }
      const { startAcpStdioAgent } = await import('./acp/stdio.js');
      await startAcpStdioAgent(opts.agent);
      process.exit(0);
    });

  const config = program.command('config').description('Configure caretaker integrations.');
  config
    .command('claude')
    .description("Register caretaker's MCP server in your Claude Code config (user scope).")
    .action(async () => {
      const { configureClaude } = await import('./config_claude.js');
      process.exit(await configureClaude());
    });
  config
    .command('zed')
    .description("Add caretaker to the agents in your Zed editor's settings.")
    .action(async () => {
      const { configureZed } = await import('./config_editor.js');
      process.exit(await configureZed());
    });
  config
    .command('jetbrains')
    .description('Add caretaker to the agents of the AI chat in your JetBrains IDEs.')
    .action(async () => {
      const { configureJetBrains } = await import('./config_editor.js');
      process.exit(await configureJetBrains());
    });

  await program.parseAsync(argv);
}
