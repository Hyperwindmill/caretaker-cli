# caretaker-types

## 0.69.0

No changes in this release.

## 0.68.0

No changes in this release.

## 0.67.0

No changes in this release.

## 0.66.1

No changes in this release.

## 0.66.0

### Minor Changes

- 6b566bd: The Caretaker inside the desktop app can be opened from a phone. **Settings → Desktop → From your phone** gives the app a port that stays the same, in place of a new one at every start, so that `tailscale serve` or a proxy of yours can point to it. The app still answers only on its own computer.

## 0.65.1

No changes in this release.

## 0.65.0

No changes in this release.

## 0.64.0

### Minor Changes

- 4bc10f9: Long conversations are compacted for the model. When one reaches the threshold (40% of the model's context window by default), caretaker leaves out the results of old tool calls or, when that is not enough, puts a note written by the model and your own messages in place of the older part, and the agent goes on. You keep the whole conversation. The threshold is a percentage of the window or a number of tokens, in Settings → General, and each agent can have its own, which editing the agent in the terminal leaves as it is. It is shown next to the context percentage, which also says when a percentage cannot work because the window of the model is not known. In the web and desktop chat you can compact at any time from the context bar or with `/compact`. It works for chats, Telegram, services and autonomous tasks; external agents keep doing it by themselves.
- 6ec76e0: In the web GUI and the desktop app the panel on the right of the chat has a first tab, **Details**: where the conversation works, with its branch and worktree, whether the agent works on the spot or coordinates tasks, its container, how full the context is, the canvases you closed and the agent. The title bar and the row under the message box keep only what you need at a glance. The panel has one width for all its tabs, the one you drag it to, and can be closed.
  
  Extensions can add a section to it, with the new point `ui.panel`. `ui.backdrop` works as before, and a page can tell whether the panel is on screen, so that a plugin can use both. The menus of `ui.composer` are now in the panel instead of above the message box.
- c32762b: Chats in Docker, off by default, in the settings of an agent: its commands run in a container, one for each chat, that sees only the chat's folder and the agent's own. It takes the project's image, or the agent's; network access can be turned off. Web and desktop chats, for agents that caretaker runs itself; everywhere else such an agent is refused instead of running on the host.

### Patch Changes

- 3c3b55d: Turning on Chats in Docker fills in an image, `node:26`, when the agent has none, instead of leaving the first command to fail. The examples in the forms name the same one.

## 0.63.0

### Minor Changes

- c206b06: Conversations can be archived: they move to a closed group at the bottom of the list, where you can open, search and restore them, and writing in one takes it out. In Settings → General you can have conversations without a message for a number of days archived, or deleted, by themselves. Pinned ones are never touched. Off by default.
- c55a4a4: The web and desktop apps have a light theme. Settings → General chooses between light, dark and automatic, which follows your system and is the default. Canvases and plugin pages follow it too, and the logo there is the round one; messages stand out in white on a light grey background. In VSCode, light editor themes are easier to read.
- f9bc034: A finished task can be opened as a GitHub pull request or a GitLab merge request, from its page or from the chat that started it. The title and description are written by the agent, or prepared from the task, and you can change them before you confirm. Official domains are recognised by themselves; for your own server choose the service in the project's settings. It uses the project's token, or `gh` / `glab` when they are signed in. Caretaker then follows the request: its checks, conflicts and new comments are on the card and can be sent back to the task, whose new commits then reach the request by themselves; when it is merged on the site the task counts as merged and its chat goes on. `gh` and `glab` can also be signed in through a variable, such as `GH_TOKEN` or `GITLAB_TOKEN`.

## 0.62.0

No changes in this release.

## 0.61.0

### Minor Changes

- ce65dd9: An agent can have a default reasoning level, chosen in its settings among those of its model (press Fetch). It counts in new chats and wherever nobody chooses: autonomous tasks, services, Telegram, `caretaker run`, sub-agents and the supervisor's own agent.

### Patch Changes

- dd6108a: Editing a saved ACP provider shows its agent (Google Antigravity, Claude, Codex…) instead of "Custom (manual command)", with the installed version of a binary agent and an Update button when the registry has another one. Picking the same agent again no longer empties the command.

## 0.60.0

### Minor Changes

- e976369: Web and desktop: system notifications for conversations, off by default (Settings → General). One comes when an agent finishes, stops with an error or waits for a confirmation, unless you are looking at that conversation; a click opens it, also when the desktop window is in the tray. Browsers allow them only over HTTPS or on localhost.

## 0.59.1

No changes in this release.

## 0.59.0

### Minor Changes

- f347b22: New provider type, **Anthropic API (Claude)**: Claude models with your own API key, and other servers that speak the Anthropic Messages API, with caretaker's own tools, prompt caching and thinking. The endpoint of a provider can now end in `/v1`, as the form's own example did: it used to give a wrong address.
- 7bda076: New provider types, **OpenAI** and **Grok (xAI)**, through the Responses API: OpenAI's newest models accept tools only there. They come with reasoning summaries, prompt caching and images, and nothing is stored on the provider's side. Other OpenAI-compatible endpoints stay as they are. Grok has not been tried with a real key yet.
- 4df0553: Supervisor mode in the web and desktop chat: a second model answers the "Ask" confirmations in your place. What is clearly part of the requested work runs, with a mark on the call; anything else asks you as before, with the supervisor's reason on the card. Off by default: turn it on next to the message box, choose who supervises (an ACP agent such as Claude can too) and write your own rules in Settings → Supervisor.
- bfa0690: The supervisor can work in scheduled services too (heartbeat, Telegram, email triage), with a switch of its own, off by default. What it does not approve does not run. Only the instructions of the service count as the owner's permission, never the text of an email; on Telegram, only what an allowed person wrote and did not forward. There the refused calls are listed in the chat, and the owner can allow one by answering. Without it, services run as before.

## 0.58.0

No changes in this release.

## 0.57.0

No changes in this release.

## 0.56.0

No changes in this release.

## 0.55.0

No changes in this release.

## 0.54.0

### Minor Changes

- 515c4c5: Caretaker speaks Italian as well as English, in the web interface, the desktop app and the VSCode sidebar. The language is picked in Settings → General and applies at once; left on Automatic, it is that of the browser or of VSCode. The tray menu and what the Telegram bot itself says follow the chosen language too. Prompts, what agents write, logs, the terminal interface and the API stay in English.
  
  Errors and the notes caretaker writes in a task keep their English text and now carry an optional `code` and `params`, so that a client can show them in another language. Plugin pages know the language through `useLanguage()`.
  
  The navigation column on the left is a little wider, to fit the longer names.
  
  The agent behind a Telegram bot now reads an English line, no longer an Italian one, when a message has images and no text.
- 82660d0: A plugin's menu above the message box now remembers its last choice for each agent, instead of one for all agents. A plugin can keep the old behaviour with `"remember": "all"` on the menu.

## 0.53.0

No changes in this release.

## 0.52.0

No changes in this release.

## 0.51.0

### Minor Changes

- 281a5b0: Typing `/` in the chat opens a menu with the commands and skills of the agent's active plugins, in the web GUI, the desktop app, the VSCode sidebar and the TUI. Skills can now be launched by hand: `/skill-name request` loads the skill at once instead of leaving the choice to the model. Slash commands, which only the TUI expanded, now work on every chat surface. The conversation keeps what you typed.
  
  For an ACP agent the menu lists the commands the agent itself advertises, with their argument hints; a new chat offers the last list that agent sent. Its commands now also work in the first message of a chat, or when caretaker has memories to add: they are sent on their own, because the agent only recognizes a command at the start of the prompt.

## 0.50.0

### Minor Changes

- d13d866: Plugins can now extend caretaker's own interface. A plugin declares its extensions in `.caretaker-plugin/extensions.json`: a scene behind the chat (`ui.backdrop`), a page with its entry in the menu (`ui.view`), a choice above the message box (`ui.composer`) and a tool the agent can call (`agent.tool`). Its pages can also follow the state of the session, add instructions for the agent, and read or change the files they declare. Pages run isolated in a sandboxed iframe, caretaker supplies React to those that ask for it, and nothing runs until you confirm what the plugin may do in Settings → Plugins. Web GUI and desktop app only.

### Patch Changes

- ca44b22: The command is now `caretaker`. `caretaker-cli` stays as an alias, so existing scripts, MCP configurations and the caretaker-tasks board keep working. `caretaker config claude` registers `caretaker mcp` for new setups. If another program already installed a `caretaker` command, npm refuses the install with `EEXIST`: remove that program first.

## 0.49.2

No changes in this release.

## 0.49.1

No changes in this release.

## 0.48.0

No changes in this release.

## 0.47.0

No changes in this release.

## 0.46.0

No changes in this release.

## 0.45.0

No changes in this release.

## 0.44.0

No changes in this release.

## 0.43.0

No changes in this release.

## 0.42.0

No changes in this release.

## 0.41.0

### Minor Changes

- 7e87323: Projects: share team settings through `.caretaker/project.json` in the repository. Registering a project imports bootstrap/teardown commands, Docker image, run budget and phase gates from the file; an opt-in "Keep in sync" checkbox writes them back on save, and the edit form offers Reimport when the file has changed. A new Import button fills Repository URL from the directory's `origin` (SSH converted to HTTPS, credentials stripped).

## 0.40.0

### Minor Changes

- ee66dc9: Projects can define `teardownCommands`, run once before a task worktree is removed (task done, discard, deletion) to release what `bootstrapCommands` set up. Failures are noted on the task and never block the removal.

## 0.39.1

No changes in this release.

## 0.39.0

No changes in this release.

## 0.38.3

No changes in this release.

## 0.38.2

No changes in this release.

## 0.38.1

No changes in this release.

## 0.38.0

### Minor Changes

- 1c4c00d: Show a notice when a newer Caretaker release is published, with a download link and a one-click update for the terminal CLI. The web GUI and desktop app show a dismissible banner; the TUI prints one line under the logo. Set `"updateCheck": false` in `caretaker.json` to turn the check off.

## 0.37.0

No changes in this release.

## 0.36.0

No changes in this release.

## 0.35.0

No changes in this release.

## 0.34.0

No changes in this release.

## 0.33.0

No changes in this release.

## 0.32.0

No changes in this release.

## 0.31.0

### Minor Changes

- 619924c: Built-in local transcription (Whisper on ONNX, `sttEngine: 'builtin'`): voice mode can run with no Docker and no transcription endpoint. Model and runtime are downloaded on demand from Settings → Voice.
- 23ad367: `set_workspace` accepts `agent_default: true` to return the chat session to the agent's own working directory.

## 0.30.0

### Minor Changes

- 4302232: Desktop assistant: a global shortcut (or `caretaker-desktop --assistant`) opens the desktop app on a fresh conversation with a configured agent, in voice conversation mode when voice is available. New `set_workspace` builtin moves the current chat session into one of the configured projects for the rest of the session.
- fb1a6af: Built-in local voice (Pocket TTS on ONNX, runtime and model downloaded from Settings → Voice), streaming playback for every synthesis engine, and a per-language pronunciation dictionary.
  
  Listing voice models from the settings form no longer sends the stored API key to an endpoint typed but not yet saved: the stored key only goes to the host it was saved for.
  
  Streamed speech waits for an adjustable playback buffer (Settings → Voice, default 500 ms) before starting and after a stall, instead of stuttering.

## 0.29.0

No changes in this release.

## 0.28.0

No changes in this release.

## 0.27.0

### Patch Changes

- be282d4: Git plugin sources are now cached under `$CARETAKER_HOME/plugin-cache` instead of `~/.caretaker/plugin-cache`. With `CARETAKER_HOME` on a persistent volume (the `caretaker-web` container), the clones used to live in the container's own home and were lost on every recreate, so plugin MCP servers failed with "Connection closed" until a refresh succeeded. Nothing changes when `CARETAKER_HOME` is unset. When it is set, refresh each git source once (or rely on refresh-on-start) to re-clone into the new location. `PLUGIN_CACHE_DIR` still overrides.

## 0.26.1

## 0.26.0

## 0.25.1

### Patch Changes

- 14a6151: ACP presets follow-ups found with a real Antigravity install:
  - Binary presets keep the registry's `args`/`env` in both provider forms (Antigravity on Linux needs `--uid=`, without it the server aborts at boot); only the command waits for Install or a pasted path.
  - A child that fails the ACP handshake now surfaces its stderr tail in the runner error instead of a bare "connection closed".
  - `auth_required` at session start: interactive chats run the agent's first advertised login method (browser OAuth for Antigravity) and retry; scheduled/autonomous runs fail with a readable hint to log in via one interactive chat first.

## 0.25.0

### Minor Changes

- b7d5a26: ACP agent census: the provider form (relabeled "External agent (ACP)") offers presets from the official ACP Agent Registry instead of hand-typed commands — npx/uvx agents prefill directly, binary-distributed agents (Google Antigravity, Cursor, goose, …) are downloaded, checksum-verified and installed under ~/.caretaker/acp/ by caretaker. New agent-level `acpMode` pins an ACP agent to one of its own permission modes (session/set_mode) so interactive chats can run auto-approved at the source.
  - Provider-type label everywhere: "External agent (ACP)".
  - Registry service: fetch/normalize/cache of the official ACP Agent Registry.
  - Binary installer: download + sha256 + extract into ~/.caretaker/acp/<id>/<version>/.
  - Bridge messages + web/VSCode hosts for registry fetch and managed install.
  - Provider form presets (webview): agent census select, install flow, "External agent (ACP)" label.
  - TUI provider presets (npx/uvx prefill; binary presets point at the web installer or manual path).
  - Agent-level acpMode: session/set_mode at session start for interactive runs.
  - Docs: census workflow in README, architecture notes in CLAUDE.md.
  - Review fixes: network timeouts on registry fetch and binary download; an agentless registry response never overwrites the last-good cache; TUI presets prefill instead of auto-saving.
  - Installer hashes the download while streaming it to disk; webview binary presets keep the command field visible (filled by Install or pasted by hand).
- 8c5e18f: New provider type `acp`: drive any Agent Client Protocol agent (claude-agent-acp, codex-acp, Google agy_acp_server, …) as a caretaker runner — side-by-side with the claude-code runner. One ACP client implementation covers chat on every surface, scheduled runs, and autonomous task cycles (planner read-only via permission policy, Docker confinement via deny-execute + a bridge-injected run_command tool).

### Patch Changes

- 29ed86f: ACP agent UI parity: the agent settings forms hide the native tool/plugin pickers, maxTurns, and model listing for ACP providers (model becomes an optional label), and interactive chats now surface a confirmation card for every permission request an ACP agent raises (previously auto-approved because `confirmTools` is empty for external runners), with "always" remembered per tool name in-session.

## 0.24.0

## 0.23.0

### Minor Changes

- e7b3202: Project ids are now user-chosen slugs and task ids are `<projectSlug>-<seq>` composites; ids are never reused after deletion. Existing numeric ids migrate automatically and byte-compatibly on first use (worktrees, containers, and managed clones keep their names). `ProjectConfig.id` and `Task.id`/`Task.projectId` are now strings; `Task.seq` and `ProjectConfig.nextTaskSeq` are new fields.

## 0.22.0

## 0.21.0

## 0.20.0

### Minor Changes

- 8662e9d: Projects can be backed by a remote HTTPS git repository: caretaker clones the repo itself (into the project directory, or a managed folder under `~/.caretaker/repos/` by default), pulls right before each task's worktree is created, and pushes task branches to the remote — after every work cycle (best-effort) and, as a hard gate, before worktrees are removed at task completion or manual discard. Access tokens are stored encrypted and passed to git via an inline credential helper (never on the command line or in `.git/config`); repository URLs carrying embedded credentials are rejected, since those would end up in both. The Projects settings UI gains Repository URL/token fields plus a Clone/Sync button with streamed progress and a derived repo-status badge (`POST /api/projects/:id/sync`, `GET /api/projects/:id/repo-status`).

  Sync is hardened against inherited state: every pull realigns `origin` to the configured URL before touching the network (so the token is never offered to a host the project didn't name), deleting a project removes its managed clone (project ids are reused, and the next project would otherwise inherit the old checkout), and a managed clone that has diverged from its upstream is reset instead of failing `pull --ff-only` forever. Network git operations now time out after 120 s, and discarding a worktree is refused while the task is running — matching the guard task deletion already had.

## 0.19.0

### Minor Changes

- 032f0ea: Add `Dockerfile.web` and `docker-compose.web.yml` to run the caretaker web GUI
  (`caretaker-cli web`) in a container on Node 24. Multi-stage build (pnpm
  filtered install + `pnpm deploy --prod` onto a `node:24-bookworm-slim` runtime
  with the git and Docker CLIs). Documents Docker-out-of-Docker (host socket
  mount) and the two identical-path volumes (caretaker home + workspaces folder)
  that autonomous-task Docker isolation requires from inside a container.

### Patch Changes

- abf3e47: Autofocus the chat composer when it becomes usable again (turn finished, tool
  confirmation resolved, or an agent selected) and on initial load. Focus is only
  restored when the webview already holds focus, so the VSCode sidebar never steals the
  caret out of the code editor. Adds a pure shouldFocusComposer predicate
  (composer_utils.ts) plus ref/useEffect wiring in Composer.tsx; no ComposerProps
  contract change.
- 1653aa1: Make the autonomous task execution log more compact: tool calls now render as
  left-aligned bubbles with a shortened preview instead of full-width blocks, and
  consecutive tool calls flow inline on a wrapping row instead of each occupying its
  own line. Hover or focus a bubble to preview its full arguments; click to pin an
  expandable, scrollable popover. The main chat and scheduler views are unchanged.

## 0.18.0

### Minor Changes

- ebfd24e: Add an optional separate synthesis endpoint (`ttsEndpoint` + `ttsApiKey`) to voice mode, so synthesis can be routed to a different host than transcription — e.g. a local openai-edge-tts container for Microsoft Neural voices while Speaches handles transcription. The transcription key is never sent to the synthesis host. The managed local backend is now parameterized over a target (`stt` / `tts`) with a two-entry spec table: `GET /api/voice/backend` returns `{ stt, tts }` and the start/stop/delete routes take `?target=stt|tts`. The voice catalogue fetcher now accepts `{"models": [...]}` (not just `{"data": [...]}`) and falls back to `/voices/all` when no TTS model carries its own voices, with voice ids read from the `"name"` key. The Voice settings tab now shows synthesis endpoint/key fields, an "Use Microsoft Edge voices" prefill button, and renders one managed-backend block per container.

### Patch Changes

- e31a33d: Fix the chat UI freezing on long conversations (around 200k tokens) in the web GUI, the
  desktop app and the VSCode sidebar. Markdown is now parsed once per message and cached,
  the message list and its items are memoized so typing in the composer no longer re-renders
  the whole thread, and collapsed tool blocks no longer mount their (often very large)
  results until expanded.

## 0.17.0

### Minor Changes

- 1db6f1d: Make a task's title and objective editable after creation. The task edit view now shows a title input and an objective textarea with Save/Cancel instead of read-only text, backed by a new `PATCH /api/tasks/:id` route and a new `mcp__task__task_update_details` tool (both accept either field on its own; a blank title is rejected, an empty objective is allowed). Edits are not blocked while a task is running — the objective is re-read at the start of each cycle.
- 17c28ce: Conversation-mode voice now speaks every finalized assistant bubble in order
  as it closes (previously only the last bubble of a turn was read), and the
  agent is told via a per-turn system-prompt block that its reply will be read
  aloud, so it writes well-punctuated, speakable prose. The mic reopens only
  after the last bubble finishes playing and the harness turn is over. Applies
  to both native and claude-code providers. The voice flag is wired end-to-end:
  the renderer sets it on the start message for conversation-mode transcripts,
  the web server forwards it to harness.run, and the VSCode host ignores it
  (voice is unavailable in the sidebar, and the field is optional). Documentation
  updated in CLAUDE.md and README.md.

## 0.16.0

### Minor Changes

- 857cf2f: Add a Delete button for the managed Speaches voice backend: `POST /api/voice/backend/delete` removes the container (`docker rm -f`) while keeping the model-cache volume and image, so a container with stale creation-time state (e.g. frozen DNS after switching networks) can be recreated with Start. Idempotent when the container is already gone; refused with 409 while a start is in flight. The Voice settings tab gains a two-step-confirm Delete button.

## 0.15.1

## 0.15.0

### Minor Changes

- 147bb16: Voice mode: let caretaker manage the local Speaches container

  An empty Settings → Voice tab offers **Use local defaults**, prefilling the form
  with the canonical local setup (Speaches on port 8969, whisper-small, Kokoro) for
  the user to review and save — including changing the port in the endpoint if 8969
  is taken on their machine.

  Settings → Voice grows a **Local backend** block that detects, starts and stops the
  Docker container behind your speech endpoint, so voice works on a machine with
  Docker without touching a terminal. Start pulls the image (about 2 GB the first
  time, with progress), launches the container, waits for it to answer, and installs
  the transcription and synthesis models you configured — Speaches does not fetch
  models on demand, so skipping that would leave the backend healthy and 404-ing on
  the first request. Stop stops the container and nothing else: the model cache is a
  named volume that survives, so the next start is quick.

  The endpoint you configure is the source of truth and the container is bound to
  match it — caretaker parses the port out of `voice.endpoint`, never rewrites it and
  never probes for a free one. So the block appears only for a loopback endpoint, and
  a busy port surfaces Docker's own error rather than being silently worked around.
  The three Docker failure modes are reported apart, because the fixes differ: not
  installed, daemon not running, and your user not being in the `docker` group.

  New optional `voice.autoStartBackend` starts the container when the web server
  boots (off by default, and available in the Electron desktop app too, since it
  forks that server). It is fire-and-forget and never fatal — the server comes up
  whether or not the backend does.

- da1ad0a: Add voice mode (dictation and hands-free conversation) using OpenAI-compatible speech services.
  The Voice settings tab can read the endpoint's installed models to turn the model and voice
  fields into pick-lists, including each synthesis model's own voices labelled by language, and a
  speaking-rate multiplier for voices that read too slowly.
  `docker-compose.voice.yml` starts a local Speaches backend so nothing leaves your machine.

## 0.14.2

## 0.14.1

## 0.14.0

### Minor Changes

- 40b303b: New `caretaker-cli config claude` subcommand: one-shot setup that registers caretaker's stdio MCP server (`caretaker-cli mcp`) in your Claude Code user-scope config, so an external Claude Code session can drive caretaker's task/project tools. It checks the `claude` CLI is installed, warns if `caretaker-cli` isn't on PATH, is idempotent (no-op if already configured), and delegates config-writing to `claude mcp add` to stay forward-compatible with Claude Code's config format.
- 776432c: New `caretaker-cli mcp` subcommand: a general-purpose MCP server over stdio that exposes caretaker's `mcp__task__*` task/project tools to external MCP clients (e.g. Claude Code), so they can inspect and steer autonomous tasks/projects symmetrically with in-harness agents — no running web server and no token. The server reuses the exact task-tool definitions and server-wrapping the per-task HTTP bridge uses (extracted into a shared `mcp/task_server.ts`), and its trust boundary is local process access to `CARETAKER_HOME`. The existing token-guarded, per-task `/api/mcp/task` bridge is unchanged.
- 401951d: claude-code agents: `--strict-mcp-config` is now **opt-in per agent** via a new `strictMcp` boolean (default off). Previously the per-run MCP config was always strict, which silently ignored the user's own `~/.claude` MCP servers. Now the default **merges** them with caretaker's, so anything set up for Claude Code (e.g. a `caretaker-cli mcp` stdio server for the `task_*` tools) is available in an in-caretaker chat too. The flag applies uniformly, autonomous task runs included. Turn **Strict MCP config** on in the agent form to restore the isolated (caretaker-only) toolset.

  Behavior change: existing claude-code agents with configured `mcpServers` go from strict to merge on upgrade — set `strictMcp: true` to keep the old behavior.

## 0.13.1

## 0.13.0

### Minor Changes

- 29c61bf: Introduce Docker environment isolation for autonomous tasks. Projects can configure a `dockerImage` (via API, config file, or settings UI) so **all** of a task's heartbeat cycles — development, planning, and the DONE-review — run inside a dedicated, isolated Docker container that bind-mounts the task's git worktree (and git metadata) at identical paths and executes as the host user. Native shell commands run in the container via `docker exec`; `claude-code` agents route their shell commands into the container via a PreToolUse settings hook, with file access confined to the working dir. `dockerImage` accepts a pullable image ref or, when it starts with `.`/`/`/`\`, a path to a Dockerfile that is built into a per-project image (`caretaker-project-<id>:latest`). In-container git is best-effort — if the image ships none, add it via a bootstrap command; commits are made host-side regardless. Requires Docker on the scheduler host.

## 0.12.2

## 0.12.1

## 0.12.0

### Minor Changes

- 6011525: feat(tasks): configurable per-cycle run budget (maxRunSeconds) at project and task level

  The per-invocation wall-clock budget is now configurable instead of a hardcoded
  value, and it's a real enforced abort for every provider — not just prompt text
  for native runs. `maxRunSeconds` resolves task → project → provider default
  (120s native, 900s claude-code) via `resolveMaxRunSeconds`, and the run (plus
  the review pass) aborts when it exceeds the budget, reusing the same
  AbortController that Pause fires. Set it on the project settings form or per task
  in the task settings; leave empty to inherit. Native runs stay additionally
  turn-bounded by `agent.maxTurns`.

- 5372744: feat(tasks): project-level bootstrap commands run once on worktree setup

  Projects gain an optional `bootstrapCommands` list. When a task worktree is
  first created (git projects only), the commands run once in order — before the
  agent's first cycle — so the agent doesn't spend tokens on setup like
  `pnpm install`. The run stops at the first command that fails and blocks the
  task with the failed command and its output as the reason. Configured via a new
  "Bootstrap Commands" field in the project settings form.

### Patch Changes

- 69d442d: fix(tasks): restore the Pause/Activate button in the task log view and make it available during planning and reviewing

  The refactor dropped the pause control from the task log header, so an autonomous
  task viewed in its log could no longer be paused. The button is back in the log
  header and, together with the task detail view, now treats `planning` and
  `reviewing` as pausable (not just `active`) — pausing an off-track agent aborts
  the current cycle (the heartbeat skips post-processing on a paused task) and
  prevents the next one, whatever phase the task is in.

## 0.11.2

## 0.11.1

## 0.11.0

## 0.10.1

## 0.10.0

### Minor Changes

- 8f3112d: Claude Code as an optional runner: new provider type `claude-code` runs agents
  through `claude -p` (stream-json) on every surface — chat, headless, scheduler,
  and autonomous tasks (task tools exposed via a token-guarded HTTP MCP bridge).
  Agents on such providers use Claude Code's own tools and permission modes
  (new per-agent permission-mode setting; unattended runs force bypassPermissions).

## 0.9.0

### Minor Changes

- d96430e: Planner SDD mode (opt-in): a new `sddEnabled` tri-state gate (task inherits from project, default off) lets the planner create and edit markdown files during the planning phase — write/edit/multiedit are wrapped with a `.md`-only path guard instead of stripped, while bash stays unavailable. Spec conventions (where/how) are left to the project's own AGENTS.md / agent prompt; the documents land on the task branch via the per-cycle WIP commit. Surfaced everywhere the other gates are: `task_create` (`sdd_enabled`), `task_get_state`, `PATCH /api/tasks/:id/flags`, task/project creation APIs, and the task/project settings UI.

### Patch Changes

- a032ea2: Task worktree auto-commits now use `chore(auto): <title>` instead of `wip: <title>` — `wip` is not a conventional-commits type, so commitlint-style hooks and wip-detecting tools warned on the machine-made commits.
- 537a413: Fix misleading planner/reviewer fallback labels: at task level an unset role falls back to the project-level role first (then the developer chain), so the empty option now reads "Project default" instead of "Same as developer"; tooltips spell out the actual chain. Project-level selects read "Same as assigned agent" (accurate there — a project role has no higher default). Also fixes the project "Planning Phase" select claiming the default is Off — the unset default is On.

## 0.8.0

### Minor Changes

- 308a369: Task agent roles and planning phase: assign a distinct PLANNER, DEVELOPER, and REVIEWER agent per project or per task (planner/reviewer degrade onto the developer chain). New default-on PLANNING phase: activated tasks start in `planning`, where the planner agent runs read-only (write/edit/multiedit/bash stripped), iterates across heartbeat cycles, and starts execution explicitly via the new `task_submit_plan` tool — the plan is persisted to the task thread and replayed to the executing agent. The DONE review gate is now toggleable per project/task (`reviewEnabled`, default on) and runs under the reviewer-role agent. New/extended APIs: `PATCH /api/tasks/:id/agent` (role param), `PATCH /api/tasks/:id/flags`, role/flag fields on task and project creation; task tools gain `task_submit_plan`, a `role` param on `task_set_agent`, and role/flag params on `task_create`.

### Patch Changes

- 28bce1c: Hide Projects settings tab from the VSCode extension

  Completes the gating introduced in 59d3703: the VSCode sidebar no longer shows the "Projects" tab in Settings either. Projects (autonomous tasks) is scheduler-driven, and the VSCode surface never boots the scheduler, so the tab was misleading there. The "Projects" settings tab and the Projects screen are now both gated to the `sidebar` layout (web/desktop) only — matching the Scheduler settings tab. Web and desktop surfaces keep full Projects functionality unchanged.

## 0.7.0

## 0.6.2

## 0.6.1

## 0.6.0

### Minor Changes

- 61a0d81: Add task archive and delete: archived tasks are hidden by default with a "Show archived" toggle and are excluded from the scheduler heartbeat; delete permanently removes a task and its messages from the store. Both are available as MCP tools (task_archive, task_unarchive, task_delete), REST endpoints, and confirm-gated UI actions. A locked/running task cannot be deleted (409) to avoid zombie resurrection by the heartbeat.

## 0.5.0

## 0.4.2

## 0.4.1

## 0.4.0

### Minor Changes

- 0eac4c4: Add OAuth authentication for http MCP servers. An explicit per-server
  "Authenticate" action runs the SDK OAuth flow (Dynamic Client Registration +
  PKCE) via an ephemeral loopback callback, and tokens are stored AES-256-GCM
  encrypted in `mcp.json`. Passive connects use the saved tokens and refresh them
  automatically; unattended runs never open a browser.

  Re-authenticating on a fresh loopback port discards the stale DCR registration
  together with its orphaned tokens, so the browser flow runs cleanly instead of
  failing a refresh against a re-registered client.

## 0.3.6

## 0.3.5

## 0.3.4

## 0.3.3

## 0.3.2

## 0.3.1

## 0.3.0

## 0.2.5

## 0.2.4

## 0.2.3

## 0.2.2

### Patch Changes

- 77d3d8a: Extracted shared static types into caretaker-types leaf package to resolve the cyclic workspace dependency between caretaker-cli and webview-ui.

## 0.2.1

### Patch Changes

- 254fba9: Extracted shared static types into caretaker-types leaf package to resolve the cyclic workspace dependency between caretaker-cli and webview-ui.
