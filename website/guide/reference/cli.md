# CLI commands

```bash
caretaker [command] [options]
```

With no command, `caretaker` starts the terminal app (TUI). `caretaker-cli`, the command's name up to 0.49, is an alias of it.

## `run [prompt...]` {#run-prompt}

Run an agent once, without a UI. `-` as the prompt reads it from standard input.

| Option | Meaning |
|---|---|
| `-a, --agent <name>` | Agent to run. Optional when exactly one agent exists. |
| `-t, --tools <list>` | Comma-separated tool names, replacing the agent's allowed tools for this run. The agent's [MCP server](../extending/mcp) tools are kept, unless the list names MCP server tools itself (`mcp__<server id>__<tool>` or `mcp__<server id>__*`). |
| `-o, --output <format>` | `plain` (streamed text, default) or `json` (one final object). |
| `-d, --dir <path>` | Directory to work in, instead of the agent's own [folder](../introduction/core-concepts#the-agent-s-folder). |
| `--read-only` | The agent may read and search, but not write or run commands. It holds for the sub-agents it calls too, and wins over `--unattended`. |
| `--sdd` | With `--read-only`: the agent may still write Markdown files, nothing else. |
| `--unattended` | Agents on an external runner ([ACP](../providers/acp), Claude Code) approve their own tool calls, since nobody is there to answer. |
| `--docker-container <name>` | Run the agent's shell commands inside this container, which you keep running and which mounts the working directory at the same path. Not for ACP agents. See [Docker isolation](../autonomous/docker#outside-a-task). |

A native agent never stops to ask in a `run`: its tools set to *Ask* run at once.

## `web`

Start the web server and the app on `http://127.0.0.1:3000`. Also starts the scheduler.

| Option | Meaning |
|---|---|
| `-p, --port <number>` | Port, default `3000`. |
| `-h, --host <string>` | Address to bind, default `127.0.0.1`. |
| `--api-port <number>` | Port of the token-protected [API listener](../integrations/api) for this run. |
| `--api-host <string>` | Address of the API listener, default the same as `--host`. |
| `--allowed-host <names...>` | Extra host names the app may be opened from. See below. |

The web port has no authentication, so it refuses requests and WebSocket connections made by other web sites open in your browser. The address the server is opened on works by itself: `localhost`, an IP address, a LAN name, or an `https` name behind a reverse proxy that passes on `Host` (or `X-Forwarded-Host`). Two cases need `--allowed-host care.example.com` (or the variable `CARETAKER_ALLOWED_HOSTS`): a public domain name over plain `http`, and a proxy that passes on neither header. A refused page answers `403` with the option to add; a refused WebSocket is logged by the server.

## `acp`

Serve your agents over stdio to an editor that speaks the Agent Client Protocol. See [Use from Zed](../integrations/zed) and [Use from JetBrains IDEs](../integrations/jetbrains).

| Option | Meaning |
|---|---|
| `-a, --agent <name>` | Agent new conversations start with. Default: the first one whose provider exists. |
| `--setup` | Open the settings in the browser, or the terminal interface when there is no browser, to add a provider and an agent, then exit. Editors run it when there is no agent to talk to. |

## `mcp`

Serve the task and project tools over stdio to an external MCP client. See [Use from Claude Code](../integrations/claude-code-mcp).

## `config claude`

Register the `mcp` server in your user-level Claude Code configuration.

## `config zed`

Add caretaker to the agents in your Zed settings. See [Use from Zed](../integrations/zed).

## `config jetbrains`

Add caretaker to the agents of your JetBrains IDEs. See [Use from JetBrains IDEs](../integrations/jetbrains).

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
| `CARETAKER_ALLOWED_HOSTS` | Same as `--allowed-host` for `web`, comma-separated. Handy with Docker. |
| `ENCRYPTION_KEY` | A 64-character hex key that encrypts stored secrets, used instead of the `encryption.key` file. |

The desktop app accepts `--assistant` to open the [desktop assistant](../voice-desktop/desktop-assistant).
