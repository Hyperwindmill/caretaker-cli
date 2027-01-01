# Files under ~/.caretaker

All of caretaker's state lives in one folder: `~/.caretaker/`, or the folder named by `CARETAKER_HOME`. Every file is readable. Configuration is written atomically (temporary file, then rename), so an interrupted write never leaves a half-written file.

| Path | Contents |
|---|---|
| `caretaker.json` | Providers, projects, services, voice, memory and desktop settings, the language and the theme of the interface and what happens to old conversations. |
| `agents.json` | Your agents. |
| `plugins.json`, `mcp.json` | Plugin sources and MCP servers. |
| `api.json` | API port and token hashes. |
| `orchestrator.json`, `orchestrator-ledger.json` | Remote orchestration settings and its message log. |
| `ui-state.json` | Small UI preferences, such as the last open project, the pinned conversations, the folders and dates closed in the chat sidebar and how it is grouped and ordered, whether thinking blocks start open and the width of the canvas panel. |
| `encryption.key` | The key that encrypts stored secrets, unless the `ENCRYPTION_KEY` environment variable provides one. Readable by you only. **Losing it makes the stored secrets unreadable.** |
| `sessions/<agent>/` | One JSONL file per conversation. |
| `session-folders.json` | The folder each agent had when conversations began to remember their own: where the older ones stay. |
| `unread-chats.json` | The conversations that finished, or failed, and the tasks that finished, that you have not opened yet. |
| `push.json` | The devices that get [notifications with the page closed](../introduction/conversations#install-it-on-your-phone), and the key that identifies this Caretaker to them (encrypted). Without it each device turns itself on again when you open Caretaker there |
| `chat-wakes.json` | The wake-ups agents asked for, and what each conversation was told of its tasks. |
| `attachments/` | Files attached to conversations. |
| `canvases/` | One JSON file per [canvas](../introduction/canvas), saved ones included. |
| `store/` | The project and task database, plus memories. |
| `scheduler-logs/` | One JSONL log per service, appended at every run. |
| `worktrees/` | Git worktrees of running tasks and of conversations that have one. |
| `repos/` | Repositories caretaker cloned for remote-backed projects. |
| `plugin-cache/` | Cloned plugin sources. |
| `acp/` | ACP agent binaries installed from the registry. |
| `voice/` | Built-in voice runtime and models. |
| `cache/` | Downloaded lists such as the ACP registry, and the commands each ACP agent last offered. |
| `AGENTS.md` | Optional: rules added to every agent's prompt, in every project. Always read from `~/.caretaker/AGENTS.md`, even when `CARETAKER_HOME` points elsewhere. |

## What is safe to delete

- `cache/`, `voice/`, `acp/` and `plugin-cache/` are downloads. Deleting them costs a new download.
- A session file deletes that conversation (its canvases stay in `canvases/`; deleting the conversation from the app removes those you did not save).
- Secrets in the JSON files are encrypted, so copying the folder to another machine needs `encryption.key` too (or the same `ENCRYPTION_KEY`).

Use `CARETAKER_HOME=/some/folder` for a separate environment, for example to try something without touching your setup. The one thing it still shares is the global `~/.caretaker/AGENTS.md`.
