# Surfaces

Every surface drives the same harness against the same `~/.caretaker/` folder: the same agents, providers, plugins, MCP servers and conversations. What differs is what each one can host.

| Surface | How to start it | Notes |
|---|---|---|
| **Web app** | `caretaker-cli web` | The full feature set. It is the only surface that runs the scheduler, autonomous tasks, services, voice and the API listener. |
| **Desktop app** | the installer from a GitHub Release | The web app in its own window, with a tray icon and a single-instance lock. It runs the full web server, so everything the web app does works here too. |
| **TUI** | `caretaker-cli` | Ink terminal app: providers, agents, plugins, MCP servers and chat. No scheduler. |
| **VSCode sidebar** | the `.vsix` from a GitHub Release | Chat and full configuration inside the editor, with the same state. No scheduler, no voice. |
| **Headless** | `caretaker-cli run "…" --agent <name>` | One-shot runs for scripts and CI; `--output json` gives a structured result. `--dir <path>` runs in that directory instead of the agent's own, and `-` as the prompt reads it from standard input. With nobody at the keyboard: `--read-only` lets the agent read and search but not write or run commands (this holds for the sub-agents it dispatches too; add `--sdd` and it may still write Markdown files, nothing else), `--unattended` lets agents on an external runner (Claude Code, ACP) approve their own tool calls. `--docker-container <name>` runs the agent's shell commands inside a container you keep running, which must mount the working directory at the same path (see [Docker isolation](../autonomous/docker#outside-a-task)); not available for ACP agents. |

::: tip Scheduled work needs a web server
The scheduler, autonomous tasks, email triage and Telegram only run while a web server process is up: `caretaker-cli web` or the desktop app. The TUI and the VSCode sidebar never start it.
:::

The web server binds `127.0.0.1` and has no authentication. To expose it, put an authenticating reverse proxy in front (it should pass on the `Host` header, see [`--allowed-host`](../reference/cli#web)). To let other programs in, use the separate, token-protected [API port](../integrations/api).
