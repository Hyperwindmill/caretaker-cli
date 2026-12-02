# CLI commands

```bash
caretaker-cli [command] [options]
```

With no command, `caretaker-cli` starts the terminal app (TUI).

## `run [prompt...]`

Run an agent once, without a UI.

| Option | Meaning |
|---|---|
| `-a, --agent <name>` | Agent to run. Optional when exactly one agent exists. |
| `-t, --tools <list>` | Comma-separated tool names, replacing the agent's allowed tools for this run. The agent's [MCP server](../extending/mcp) tools are kept, unless the list names MCP server tools itself (`mcp__<server id>__<tool>` or `mcp__<server id>__*`). |
| `-o, --output <format>` | `plain` (streamed text, default) or `json` (one final object). |

## `web`

Start the web server and the app on `http://127.0.0.1:3000`. Also starts the scheduler.

| Option | Meaning |
|---|---|
| `-p, --port <number>` | Port, default `3000`. |
| `-h, --host <string>` | Address to bind, default `127.0.0.1`. |
| `--api-port <number>` | Port of the token-protected [API listener](../integrations/api) for this run. |
| `--api-host <string>` | Address of the API listener, default the same as `--host`. |

## `mcp`

Serve the task and project tools over stdio to an external MCP client. See [Use from Claude Code](../integrations/claude-code-mcp).

## `config claude`

Register the `mcp` server in your user-level Claude Code configuration.

## `orchestrator-demo`

Run an in-memory demo orchestrator for trying [remote orchestration](../integrations/orchestration).

| Option | Meaning |
|---|---|
| `--token <token>` | Required. Bearer token clients must send. |
| `-p, --port <number>` | Port, default `4000`. |
| `-h, --host <string>` | Address, default `127.0.0.1`. |
| `-n, --name <name>` | Display name it reports. |

## Environment

| Variable | Meaning |
|---|---|
| `CARETAKER_HOME` | Folder for all of caretaker's state, default `~/.caretaker`. |
| `ENCRYPTION_KEY` | A 64-character hex key that encrypts stored secrets, used instead of the `encryption.key` file. |

The desktop app accepts `--assistant` to open the [desktop assistant](../voice-desktop/desktop-assistant).
