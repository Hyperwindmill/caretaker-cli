# Surfaces

Every surface drives the same harness against the same `~/.caretaker/` folder: the same agents, providers, plugins, MCP servers and conversations. What differs is what each one can host.

| Surface | How to start it | Notes |
|---|---|---|
| **Web app** | `caretaker web` | The full feature set. It is the only surface that runs the scheduler, autonomous tasks, services, voice, [canvases](./canvas), the [supervisor](./supervisor) in the chat and the API listener. |
| **Desktop app** | the installer from a GitHub Release | The web app in its own window, with a tray icon and a single-instance lock. It opens again with the size, position and maximized state you left (on Linux with Wayland the desktop chooses the position). It runs the full web server, so everything the web app does works here too. |
| **TUI** | `caretaker` | Ink terminal app: providers, agents, plugins, MCP servers and chat. No scheduler. |
| **VSCode sidebar** | the `.vsix` from a GitHub Release | Chat and full configuration inside the editor, with the same state. No scheduler, no voice. |
| **Zed, JetBrains IDEs and other ACP editors** | `caretaker acp`, started by the editor | Chat with your agents in the editor's own agent panel. See [Use from Zed](../integrations/zed) and [from JetBrains IDEs](../integrations/jetbrains). No scheduler. |
| **Headless** | `caretaker run "…" --agent <name>` | One-shot runs for scripts and CI, with options for unattended work. See [`run`](../reference/cli#run-prompt). |

How the list of chats works, and what happens to an agent when you leave its chat, is in [Conversations](./conversations).

::: tip Scheduled work needs a web server
The scheduler, autonomous tasks, email triage and Telegram only run while a web server process is up: `caretaker web` or the desktop app. The TUI and the VSCode sidebar never start it.
:::

## On a phone

The web app fits a phone's screen: open its address in the phone's browser. The sections and the list beside them (chats, saved canvases, settings) become one menu, which the button at the top left opens. Choosing something closes it, and so does a tap outside. The number on the button counts what waits for you. To pin, archive or delete a chat, open it: its buttons are then in the list. In a task, tap **Checklist** to see its items.

## Access

The web server binds `127.0.0.1` and has no authentication. To expose it, put an authenticating reverse proxy in front (it should pass on the `Host` header, see [`--allowed-host`](../reference/cli#web)). To let other programs in, use the separate, token-protected [API port](../integrations/api).
