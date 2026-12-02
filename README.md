<p align="center">
  <img src="packages/cli/assets/caretaker.png" alt="caretaker" width="220" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@hyperwindmill/caretaker-cli"><img src="https://img.shields.io/npm/v/@hyperwindmill/caretaker-cli?color=1FA3E5&label=npm" alt="npm version" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-FSL--1.1--MIT-blue" alt="license" /></a>
</p>

# caretaker

Yet another agent harness. Yes — but built the way I want one to be.

A terminal-native home for your agents that you can also drive from a local web app, an Electron desktop app, or a VSCode sidebar. You create _named agents_, each with its own identity, its own tools, its own working directory, and its own conversations. You bring your keys. They do the work. All on-disk state lives under `~/.caretaker/`.

## Surfaces

The harness, agents store, plugins, MCP servers, skills, slash commands and confirm gate are shared by every entry point. **The web server is the functional superset** — some features only ship there, and both the desktop app and the web GUI run on top of it.

- **Web server (`caretaker-cli web`)** — `pnpm -F @hyperwindmill/caretaker-cli dev web` (or `caretaker-cli web --port 3000`) starts a local Hono + WebSocket server that serves the webview as a desktop-grade two-column web app. It is the only surface that boots the **scheduler** (see below), and it hosts the **Services** settings tab and the **Execution Console**.
- **Desktop (`caretaker-desktop`)** — an Electron shell in [`packages/desktop`](packages/desktop). It is **not** a separate GUI: the main process picks a free port, forks the CLI's own web server (`caretaker-cli web`) as a child process, and frames `http://127.0.0.1:<port>` in a `BrowserWindow` with a system tray and single-instance lock. Because it runs the full web server, **the scheduler runs under the desktop app too**. Build/run with `pnpm desktop:dev`, package installers with `pnpm desktop:dist` (electron-builder targets Windows/macOS/Linux).
- **TUI** — `pnpm -F @hyperwindmill/caretaker-cli dev` launches the Ink terminal app. Manage providers, agents, plugins, MCP servers, and chat. It does **not** run the scheduler and does not expose the scheduler UI.
- **VSCode sidebar** — [`packages/vscode-extension`](packages/vscode-extension) embeds the harness as an ESM library (no subprocess). Same `~/.caretaker/` state, same agents, same conversations. Full Providers / Agents / Plugins / MCP configuration is available from the sidebar Settings panel; only the scheduler is missing because the daemon is not booted here.
- **Headless** — `caretaker-cli run [prompt...] --agent <name>` does one-shot dispatches for scripts and CI; `--output json` for a structured blob.

> **Scheduler availability in one line:** scheduled work fires whenever a web-server process is up — that means `caretaker-cli web` **or** the desktop app, but never the bare TUI or the VSCode sidebar.

## What makes it caretaker

### Quick setup

`pnpm install`, `pnpm -F @hyperwindmill/caretaker-cli dev`, and the first-run wizard walks you through adding a provider and creating your first agent. No accounts, no daemons, no signup.

State lives under `~/.caretaker/`: JSON for config, JSONL for chat sessions and scheduler logs, plus a [`@morphql/store`](https://www.npmjs.com/package/@morphql/store) folder database under `~/.caretaker/store/` that backs the task/project system (see below). It's all readable, inspectable, deletable. Override the root with `CARETAKER_HOME=/path/to/dir` and you have an isolated environment in one env var. Writes go through a tmp-file + atomic rename, with a Windows-safe retry on `EACCES`/`EPERM`/`EBUSY` so Defender or OneDrive locking the file doesn't corrupt your config.

### BYOK — bring your own keys

Any OpenAI-compatible provider works: hosted endpoints, internal gateways, local model servers. Add a base URL and an API key; the UI auto-fetches the model list from `/v1/models` so you pick from real options instead of typing model strings. The provider client streams chat completions over SSE — no provider-specific SDK.

Secrets at rest are AES-256-GCM encrypted: plugin-source auth tokens, MCP server credentials, scheduler Telegram bot tokens, email service IMAP and SMTP passwords. The encryption key is persisted with mode 0600.

### Claude Code as a provider

Instead of an OpenAI-compatible endpoint, a provider can be `type: 'claude-code'`: agents on it run through your local [Claude Code](https://claude.com/product/claude-code) CLI instead of an HTTP API. Requirements: Claude Code installed and already authenticated (`claude` on your `PATH`, or point `command` at the binary) — caretaker never handles Claude Code credentials itself, it just spawns `claude -p` and streams the result back into the chat, exactly like any other agent.

Claude Code agents use Claude Code's own tools and its own permission modes instead of caretaker's tool picker and confirm gate — set a permission mode per agent, or let it fall back to whatever `~/.claude/settings.json` already has configured. By default a claude-code agent's MCP servers are **merged** with your own `~/.claude` MCP config, so anything you've set up for Claude Code is available in the chat too — including a `caretaker-cli mcp` stdio server (see below), which is how you give a chat agent the `task_*` tools. Flip **Strict MCP config** on per agent to use only caretaker's servers instead (`--strict-mcp-config`). Chat sessions resume the same underlying Claude Code session turn over turn, so context and history stay continuous. Scheduler and autonomous-task runs are unattended, so they always run with permissions bypassed; the autonomous task tools (`task_create`, `task_complete`, etc.) reach a claude-code agent through a small local HTTP bridge that **only the web server starts** — so autonomous tasks and the cron/Telegram scheduler need `caretaker-cli web` (or the desktop app) running, same as any other scheduled work.

> Uses your local Claude Code session; Anthropic may bill programmatic use as extra usage.

Windows users whose Claude Code was installed via npm should set the provider `command` to the full path of `claude.exe` — npm's `.cmd` shim cannot be spawned directly.

_Claude and Claude Code are trademarks of Anthropic, PBC. This project is an independent open-source tool and is not affiliated with, endorsed, or sponsored by Anthropic._

### ACP agents as providers

You can also use agents that speak the [Agent Client Protocol](https://agentclientprotocol.com) (ACP v1, JSON-RPC over stdio) by configuring a provider with type **External agent (ACP)**. Instead of an HTTP endpoint, caretaker spawns the agent server executable and communicates with it using the standardized protocol.

Pick the agent from the census in **Settings → Providers**:

- **npx/uvx presets** (e.g. Claude Agent ACP, Codex ACP) prefill the command and arguments immediately and work out of the box (Node ≥ 18 required).
- **Binary agents** (e.g. Google Antigravity, Cursor, goose) get an **Install** button that downloads, verifies checksums, and installs the binary under `~/.caretaker/acp/` (Linux `.zip` extraction requires `unzip`).
- **Custom (manual command)** remains available for any ACP agent not in the registry or local development builds.

Agents on an ACP provider can optionally specify a **Session mode** (`acpMode`) to pin the agent to one of its advertised permission modes (e.g. `acceptEdits` or `bypassPermissions`) via `session/set_mode` at session start.

#### Authentication & Tools

- **Authentication**: credentials belong to the agent, never to caretaker. When an agent reports that authentication is required at session start, an interactive chat starts the agent's own default login method (for Antigravity that is a Google OAuth page in your browser) and retries once it completes; the thinking panel lists the other methods the agent offers. Scheduled and autonomous runs never start a login — run one interactive chat with that agent first, or log in with the agent's own CLI (e.g. `claude login`).
- **Tools and Capabilities**: Like `claude-code`, ACP agents own their own tools and execution loop. Caretaker's tool pickers and plugin skill injection do not apply to ACP agents.
- **Docker Confinement**: For autonomous tasks configured with a Docker container, caretaker auto-denies direct `execute` tool requests and exposes a container-bound `run_command` tool over the task bridge. *Note:* this confinement relies on the ACP agent forwarding permission requests to the client. Adapters that do not forward `execute` permission requests are unfit for Docker-confined tasks until verified.

### Agent identities, not "an agent"

Caretaker is built around having _several_ agents that mean different things to you — a code agent rooted in one repo with a focused toolset, a writing agent in your notes folder with no shell, a research agent with read-only tools and web fetch.

Each agent has its own model, system prompt, working directory, allowed tools, plugins, MCP servers, and persistent chat history. You switch between them; they don't bleed into each other.

### Closed by default

A new agent has _zero_ tools. You opt in, one by one, in a tri-state picker: `[ ]` off, `[x]` allowed, `[!]` allowed-but-confirm-each-call.

The runtime confirm gate prompts before every call to a `[!]` tool: _Run once_, _Always (this session)_, or _Reject_. "Always" is per-session — a restart restores caution. A gate that throws is treated as reject. Esc rejects the single call without aborting the run.

There is no implicit shell, no implicit filesystem write, no surprise capability. The one exception is `get_agent_context` (pure read-only introspection of token usage), which is always available because there is no reason to hide it.

### Caretaker agents have a prelude

What makes an agent a _caretaker_ agent and not a generic chat completion is a small, always-prepended system prompt. It tells the model it is a caretaker, and that being one means three things: **care about the goal** (the task is successful only when the user is satisfied), **care about the environment** (check that actions are never harmful), and **care about the project** (every change should leave it better — when the requested path won't, push back and propose a better one).

The prelude is followed by your agent's own system prompt, then the active plugin/skill blocks, then project context: `AGENTS.md` and the most commonly used alternatives, walked up from the agent's working directory, plus equivalent files in your home for cross-project rules, and finally a `<runtime-info>` block. Everything is capped at 100 KB/file and 250 KB total, with `@<file>` refs resolved single-pass. The order is stable across every turn, so the model's sense of where it is doesn't drift.

### A soft filesystem jail

Tools that touch files refuse paths outside the agent's working directory and don't follow symlinks out of it. `write` enforces read-before-write. `edit` and `multiedit` rely on exact `oldString` match as an implicit invariant. `delete` removes a single file or an empty directory, never recursively. `move` never overwrites an existing destination.

None of this is a security boundary against an adversary; all of it stops the boring accidents that happen ten times a day. See [SECURITY.md](SECURITY.md) for the honest security model.

### Plugins, MCP, skills, slash commands

Agents can pull in plugins from git repositories or local paths. Sources are managed from the TUI/web GUI (add, refresh, remove); each agent then opts in to the plugins it wants. Three manifest kinds are discovered: `cc-marketplace` (`.claude-plugin/marketplace.json`), `cc-plugin` (`.claude-plugin/plugin.json`), and a skill-glob fallback (every `**/SKILL.md`). A single plugin record can ship:

- **skills** — markdown blocks injected into the system prompt when the agent opts in, plus the `list_skills` / `read_skill` builtins so the model can pull a skill in on demand.
- **slash commands** — `/foo args` parsed from the chat input. Per-agent gating via `agent.plugins`; arguments expand via `$1..$9` / `$ARGUMENTS`. Mirrored on the agent side as `list_commands` / `invoke_command`.
- **managed agents** — extra agent rows that show up alongside the ones you created by hand.
- **MCP servers** — both stdio and HTTP/SSE clients are pooled and tracked; tools, prompts and resources are surfaced through the same registry as native builtins.

Refresh failures preserve the previous good state, so an outage doesn't strip plugins mid-session. Managed agents and managed MCP servers follow a cascading-delete model tied to their source plugin.

### Sub-agent dispatch

When you opt the agent into `list_agents` and `invoke_agent` (same tri-state as every other tool), the agent can dispatch work in two modes:

- **Named** — `invoke_agent({name, task})` dispatches a configured agent. The child inherits provider/model/tools/plugins/mcpServers/workingDir from the caller when its own fields are empty, but **never** `systemPrompt` or `maxTurns`. Self-invocation is rejected.
- **Anonymous** — `invoke_agent({task})` (no `name`) spins up an ephemeral generic agent that inherits everything from the caller and has no `systemPrompt` of its own; the task IS the prompt. Useful for delegating speculative subtasks without polluting the parent's history or dragging the parent's identity along. Works even when only one agent is configured.

Recursion is capped at depth 5. The confirm gate is plumbed all the way through, so the user still gates child tool calls.

### Autonomous task/project system

Beyond one-shot chats, caretaker ships a task/project system backed by the `@morphql/store` folder database under `~/.caretaker/store/`. It models **Projects**, **Tasks** (draft / planning / active / reviewing / paused / blocked / done, with checklist items and no-progress guards; tasks can also be archived or permanently deleted), and **TaskMessages**. A family of built-in `mcp__task__*` tools (`task_create`, `task_get_state`, `task_update_checklist_item`, `task_update_details`, `task_add_message`, `task_complete`, `task_block`, `task_unblock`, `task_yield`, `task_activate`, `task_unpause`, `task_search`, `project_list`, `task_discard_worktree`, `task_archive`, `task_unarchive`, `task_delete`, `task_set_agent`, `task_submit_plan`) lets agents advance long-running objectives one step per invocation. A dedicated scheduler tick drives active tasks autonomously with per-invocation time and turn budgets. Archived tasks are hidden from the default list and excluded from the scheduler; the web GUI has a "Show archived" toggle and a delete action (confirm-gated) that permanently removes a task and its messages. A task's **title and objective are editable** from its edit view in the web GUI — change either, press **Save**, and the next cycle picks the new text up; a running task is not interrupted (the same edit is available to agents as `task_update_details`).

Each task can run with **three distinct agent roles**, configurable per project and per task: a **planner**, a **developer** (the classic task agent), and a **reviewer**. Unset roles simply fall back to the developer, so a single-agent setup behaves exactly as before. New tasks start in a **planning phase** (on by default, toggleable per project/task): the planner explores the workspace **read-only** — write/edit/bash tools are stripped — and must submit an explicit implementation plan with `task_submit_plan` before execution begins; the plan lands in the task thread and is replayed to the developer on every cycle. An opt-in **SDD mode** (per project or per task, off by default) lets the planner write markdown documents — specs, plans, ADRs — during planning, following the project's own documentation conventions; everything else stays read-only and the docs land on the task branch together with the plan.

When a task's project lives in a git repo, the harness gives it a **dedicated worktree on its own branch** (`caretaker/task-<id>-<slug>`): the autonomous agent works in isolation instead of your live tree, each cycle's progress is committed as a WIP commit, and when the task is done the worktree is removed while the branch stays behind for you to review or merge — nothing autonomous ever lands on `main`. Before a task is finalized, it goes through a **review gate** (on by default, toggleable per project/task): instead of finalizing, the task enters a `reviewing` state (shown as active in the UI) and an independent review pass — run by the reviewer-role agent — inspects the branch on the next tick; if it requests changes, the task reopens so the agent addresses the feedback next cycle (capped at three rounds); only a passing review removes the worktree and marks it done. A third round that still requests changes **blocks** the task instead of finishing it — worktree and branch are kept — and each manual unblock gives the developer one more attempt followed by one more review. A review that cannot run at all (provider error, time budget exceeded) blocks the task too, rather than letting it through unreviewed. Projects that aren't git repos simply run in place and finalize directly, unchanged. If a `dockerImage` is configured for the project, **all** of its tasks' heartbeat cycles — development, planning, and the review pass — run inside a dedicated Docker container (`caretaker-task-<taskId>`) that bind-mounts the task worktree (and the git metadata) at identical paths and executes as the host user, so shell work and dependencies stay isolated in a reproducible environment. Native `bash` commands run via `docker exec`; `claude-code` agents run on the host but route their shell commands into the container via an automatic settings hook, with file access confined to the working dir. In-container `git` is best-effort — if your image doesn't ship it, add it via a bootstrap command (e.g. `apt-get install -y git`); commits happen host-side regardless. Docker must be installed on the machine running the web server/scheduler.

Projects can be **remote-backed** by setting a Repository URL (`https://...`) and optional access token in Project Settings. Caretaker clones the repository host-side (into the project working directory, or a managed folder under `~/.caretaker/repos/<projectSlug>` by default), pulls right before each task's worktree is created, and pushes task branches back to the remote — after every work cycle (best-effort) and, as a hard gate, before worktrees are removed at task completion or manual discard. Access tokens are stored encrypted and passed to git via an inline credential helper (never on argv or in `.git/config`). The Projects UI includes a **Clone now / Sync now** button with progress streaming and a live repo status badge. If a push fails at task completion, the task is blocked with the reason and its worktree is kept so you can fix credentials/remote and unblock to retry.

`dockerImage` accepts either a **pullable image ref** (`node:24`, `ghcr.io/org/img:tag`) or a **path to a Dockerfile** — any value starting with `.`, `/`, or `\` is treated as a Dockerfile path (resolved against the project dir, built with its own directory as context) and built into a per-project image (`caretaker-project-<projectSlug>:latest`), rebuilt (cached) when a container is next created. This is the easiest way to get a project-tailored environment (right runtime + package manager + system libs) without maintaining a separate registry image.

You can point it straight at a **product's runtime image**, even one whose `ENTRYPOINT` boots services (apache, supervisord, sshd, …): caretaker keeps the container alive by **overriding the entrypoint** with a `sleep` keep-alive and uses it purely as an isolated shell target (`docker exec`), so the image's service stack is never started. That matters because the container runs as your non-root host user — an entrypoint that tries to start root-owned services would fail to setuid, exit, and take the container (and the in-flight bootstrap/agent run) down with it.

Because the container runs as **your host user** (not root — so files it writes stay yours), a global install like `npm install -g pnpm` fails with `EACCES` (the global dir is root-owned). Put your **package manager in the image** (via a Dockerfile path as above, e.g. `FROM node:24` + `RUN corepack enable pnpm`) and use `bootstrapCommands` only for **dependencies** (`pnpm install`). Installing a package manager at runtime as a non-root user (`npm i -g …`) won't work, and one-shot workarounds like `npx pnpm install` don't leave `pnpm` on `PATH` for later cycles.

**`bootstrapCommands` is a list, not a script.** Each entry is run as a *separate* shell invocation at the worktree root (in the container when Docker is active) — shell state does **not** carry across entries, so a `cd` on one entry has no effect on the next; that entry, and every one after it, still runs from the worktree root. Chain dependent steps inside a single entry with `&&` (e.g. `"cd include/libraries && php ../../composer.phar install"`), not as separate list items. The list stops at the first non-zero exit and the task is blocked with the failed command and its output.

**`teardownCommands` undoes what bootstrap set up.** Run once, in order, right before the worktree is removed — task done, manual discard, task deletion — so per-worktree resources (databases, containers, ports) don't pile up. Same rules as bootstrap: each entry is a *separate* shell invocation in the same directory (in the container when Docker is active, before the container is removed). Unlike bootstrap it **never blocks**: every entry runs even if an earlier one failed, each failure (command, exit code or timeout, output tail) is noted as a message on the task, and the worktree is removed anyway — a teardown that could block would leave worktrees behind, which is the problem it exists to solve. Each entry has a 5-minute timeout. Make entries idempotent: teardown may run on a worktree whose bootstrap failed half-way, and may run again if a removal is retried after a later step failed. Under Docker, a stopped task container is started first so the entries can run — and if it cannot be revived (it was removed, or the start failed) the teardown is skipped with a note on the task rather than run on the host, since the project asked for container isolation. Example, next to a matching bootstrap:

```jsonc
"bootstrapCommands": ["sh dev/worktree-env.sh"],
"teardownCommands": ["sh dev/worktree-env.sh --drop"],
```

**Share project settings with your team: `.caretaker/project.json`.** A repository can carry the team-shareable part of its caretaker settings in `.caretaker/project.json`: `bootstrapCommands`, `teardownCommands`, `dockerImage`, `maxRunSeconds`, `planningEnabled`, `reviewEnabled`, `sddEnabled`. Agents, paths, the repository URL and tokens are personal or secret and never go in it.

```json
{
  "bootstrapCommands": ["pnpm install"],
  "teardownCommands": ["sh dev/worktree-env.sh --drop"],
  "dockerImage": "./docker/Dockerfile",
  "maxRunSeconds": 600,
  "reviewEnabled": true
}
```

When you register a project whose directory contains the file, the form fills those fields from it. Nothing runs until you save, so you can review the commands first. To write your changes back, tick **Keep .caretaker/project.json in sync**: every save of that project rewrites the file, and committing it is up to you. With the box unticked, your changes stay local and never touch your colleagues' file. When the file in the repo no longer matches the project, the edit form says so and offers **Reimport**. Next to Repository URL, **Import** fills the field from the directory's `origin` remote, converting an SSH remote to HTTPS and dropping any credentials in the URL. The file can only be written into a git repository (it exists to be committed), so sync is not offered for a plain folder or a managed clone. Saving a remote-backed project points the directory's `origin` at the Repository URL, so a checkout cloned over SSH ends up with an HTTPS `origin`. Commit the file once you write it: an untracked copy makes caretaker's `git pull` fail as soon as a colleague pushes theirs.

**Drive it from outside, too.** The same `mcp__task__*` tools are exposed to any external MCP client over stdio by `caretaker-cli mcp` — so a Claude Code session editing your repo can inspect and steer these tasks/projects symmetrically with the in-harness agents, instead of hand-editing the folder DB:

The easiest way to wire this into your own Claude Code is `caretaker-cli config claude`: it checks that the `claude` CLI is installed, then registers the server in your user-scope Claude Code config (idempotent — a no-op if it's already there). Or do it by hand:

```jsonc
// .mcp.json  (or: claude mcp add caretaker -- caretaker-cli mcp)
{ "mcpServers": { "caretaker": { "command": "caretaker-cli", "args": ["mcp"] } } }
```

No web server and no token are needed: the server operates on the `CARETAKER_HOME` store it inherits from the client's env, and it exposes only the task/project tools — no file/bash/edit builtins (your external client has its own). Its security model is deliberately "local process access to the store" — the very boundary the TUI already trusts (anyone who can spawn it could already edit the store directly). The token-guarded, per-task `/api/mcp/task` HTTP bridge that feeds in-harness `claude-code` agents is a separate, unchanged surface.

### Scheduler

Services are configured from the **Services** settings tab. Of the four service types `heartbeat` and `email_triage` are cron-scheduled and `telegram` polls; an `email` service is a credentials record and is never ticked — see **Email** and **Email triage** below.

The web server boots an in-process background scheduler that ticks every 15 s. It runs **three** loops:

- **Cron heartbeat** — a standard 5-field cron expression (`* * * * *`, lists, ranges, step patterns) fires a one-shot run of the agent with a fixed prompt. Tool calls auto-approve (it's unattended).
- **Telegram poller** — polls Telegram `getUpdates` and routes incoming messages to the agent as an interactive conversation. The bot token is encrypted at rest; the offset is committed atomically before processing to prevent duplicate runs. Several messages sent in a row get **one** reply, written with all of them in view, instead of one reply each. You can send **images** (photos, or files with an image type) and the agent sees them; an image sent with a caption goes straight through, while an image sent on its own waits a few minutes for the text you are probably still typing — unless you have just been talking, in which case it goes through right away because the agent already has the context. Anything the bot cannot handle (video, audio, voice notes, other file types) gets told to you instead of being silently ignored, and a message that arrives while the agent is still working is now held and delivered when it finishes rather than refused. Note that Claude Code and ACP agents receive the text but not the images. The **Allowed Chat IDs** whitelist is the only access boundary — without it, anyone who knows the token can execute every tool the agent has enabled, which the UI calls out explicitly.
- **Autonomous task heartbeat** — advances the task/project system described above, independent of any configured scheduled task. Each cycle runs the agent for the task's current phase (planner / developer / reviewer); git-backed tasks run in a dedicated worktree/branch, commit progress each cycle, and pass through a review gate (when enabled) before the worktree is cleaned up at DONE.

Each task gets its own JSONL execution log under `~/.caretaker/scheduler-logs/`; the web GUI's Execution Console shows past runs with full message rendering. Heartbeat and email triage services also have a **Run now** button (▶ in the Services list): it starts a run immediately, even when the service is Off, and opens the console on it. A run in progress, whether started by hand or by its cron, is shown live at the top of the console and is replaced by its saved log once it finishes. The task thread is a timeline: every autonomous cycle (developer, planner, review) is a card, and clicking it opens that cycle as a chat — live while it runs, with its text, thinking and tool calls, and a closing note with its handoff. Cycles are stored as sessions under the agent (hidden from the chat list, deleted with their task); legacy tasks keep their old thread. In the task thread itself, tool calls render as compact left-aligned bubbles — hover (or focus) one for a preview of its full arguments, or click to pin an expandable popover — keeping the log readable even when a cycle touches many files. Remember: the scheduler only runs where the web server runs (`caretaker-cli web` or the desktop app), never under the bare TUI or VSCode.

### Email

An **email** service in the **Services** tab holds one mailbox: IMAP settings (host, port, user, password, TLS) to **read**, plus the SMTP settings to **send**. Each half is optional — leave the SMTP host empty and the account cannot send, leave the IMAP host empty and it cannot be read. `From`, SMTP username and SMTP password default to the IMAP username/password, so a normal mailbox needs only a host and a port. Both passwords are encrypted at rest; Gmail/Outlook want an **app password**, not the account password.

Agents get four tools:

- `email_list_accounts` — the account names to pick from, each with its From address, whether it can send and/or be read, and its allowlists. Passwords are never returned.
- `email_send` — send a message through the account you name. `body` is the plain-text version and is always required. For a formatted mail the agent writes `body` in markdown and sets `markdown: true` (converted for it, so the content is written once), or passes its own `html`; either way both parts are sent and the recipient's client picks. No attachments.
- `email_fetch` — read the oldest unread messages and mark them read, so a later run does not see them again. Bodies are plain text (HTML mail is converted) and may be truncated; attachments are listed by name, not downloaded.
- `email_read` — read one message by its UID without marking it read. A message from a sender your allowlist refuses reads as "not found".

**Reading mail is scheduled by an ordinary heartbeat, not by the account.** There is no email poller: you add a `heartbeat` service with the cron you want and a prompt like *"read the new mail on the 'Work' account, at most 10 messages, and open a task for anything that looks like an order"*. The cron, the agent and the on/off switch are the heartbeat's; the per-run limit and an optional subject filter are arguments the agent passes. Two different treatments of one mailbox — say, one for invoices and one for support — are simply two heartbeats.

Three boundaries protect an account, and none of them depends on the agent behaving:

- **Agents allowed to use this account** — tick the agents that may touch it. An account scoped to other agents is *invisible*: it is not listed, and naming it reads as "unknown account". Ticking nobody leaves it open to every agent.
- **Allowed Recipients** — a comma-separated glob list (`*@example.com`, `boss@corp.com`, or a bare `*`) checked against every To/Cc/Bcc address *before* any connection is opened, so a refused recipient means nothing was sent.
- **Allowed Senders** — the same syntax, applied to incoming mail. Messages from anyone else are never handed to the agent, and are left unread for you.

**An empty list allows everything** in all three cases — fill them in before leaving an account to unattended work. The per-call ceilings (50 messages, 8000 characters of body) are enforced in the tool, not requested in the prompt.

Reach mirrors the task tools: native agents opt into `mcp__email__*` from the tool picker, and both MCP surfaces (the `caretaker-cli mcp` stdio server and the per-task bridge that feeds `claude-code` agents) serve them — so an autonomous task, including one running in Docker, can mail you a report. The read-only **planner** phase can list and read but not send. `docker-compose.mail.yml` ships a GreenMail container (SMTP `127.0.0.1:3025`, IMAP `3143`, no auth) for trying all of this locally.

### Email triage

An **email triage** service reads the unread mail of an email account on a cron schedule, has one agent sort it, and mails you a single report. Fields:

- **Account** — the `email` service to triage (it must be enabled and able to both read and send; if it is scoped to specific agents, the triage agent must be one of them).
- **Agent** — who runs the triage.
- **Recipients** — comma-, semicolon- or newline-separated addresses that receive the report. They are not checked against the account's Allowed Recipients: you typed them.
- **Max emails per run** — default 50, up to 200.
- **Subject prefix** — default `[Email Triage]`; the subject reads `<prefix> <N> emails triaged — <date time>`.
- **Instructions** — optional, appended to the built-in rubric. This is where your own criteria and the report language go (the shipped rubric is English). Section headers (`## IMPORTANT`, `## INFORMATION`, `## TRASH`) stay literal whatever the language.
- **Cron** — standard 5-field expression.

Each run lists the unread messages (only those from allowed senders), the agent classifies them into IMPORTANT, INFORMATION and TRASH, opening a body only when the subject is not enough, and the report is emailed. **Messages are marked read only after the report has been delivered.** If anything fails first — the agent errors or times out (15 minutes), the report is malformed, SMTP refuses it — the mail stays unread and the next cron match tries again. With no unread mail nothing runs and nothing is logged. A run also fails (and repeats on the same mail at the next cron match) if the agent hits its `maxTurns` before finishing: raise `maxTurns` or lower Max emails. Only the oldest 200 unread messages are scanned; if all of them are from senders outside the account's Allowed Senders, the run fails with a log entry saying so. Read, move or delete those messages (or widen the allowlist) so triage can see newer mail. Runs appear under the service's Logs button.

Mail bodies are untrusted input and can try to instruct the agent. Caretaker does not remove any of the agent's tools for this run, so use a **dedicated triage agent with read-only tools** (no shell, no write tools, no send).

### Voice Mode (dictation & hands-free conversation)

The local web GUI and Electron desktop app offer voice control powered by local or remote OpenAI-compatible speech services (such as [Speaches](https://github.com/speaches-ai/speaches) or local Whisper/Kokoro endpoints):

- **Dictation mode** — Click the mic icon in the composer to speak your prompt. Speech is transcribed directly into the message draft without auto-sending, so you can edit before submitting.
- **Conversation mode** — Hands-free continuous voice loop. Speak a turn; VAD (Silero) detects speech-end, transcribes the audio, sends the prompt, streams the assistant's response, and speaks the response using your chosen TTS model. Every finalized reply bubble is spoken in order as it closes — including what the agent says before a tool call — so a tool-heavy turn is audible throughout, not silent until the end. The agent is told its reply will be read aloud, so it writes well-punctuated, conversational prose. The mic reopens automatically after the last bubble finishes playing and the turn is over, so you can reply naturally.
- **Privacy & security** — API keys are encrypted at rest (`~/.caretaker/caretaker.json`) and proxied through the local web server (`/api/voice/transcribe`, `/api/voice/speak`, `/api/voice/preview`); credentials never leak to browser code. Configure speech endpoints and models from the **Voice** settings tab.

> Voice mode is available in the Web GUI and Electron desktop app; it is omitted from the VSCode sidebar (webview CSP blocks mic access) and TUI.

**Getting a local backend running — the managed way.** If you have Docker, caretaker can run the [Speaches](https://github.com/speaches-ai/speaches) container for you, so nothing leaves your machine and you never open a terminal. On an empty **Settings → Voice** tab, press **Use local defaults** — it fills the form with this exact setup (endpoint `http://127.0.0.1:8969/v1`, no API key, transcription model `Systran/faster-whisper-small`, synthesis model `speaches-ai/Kokoro-82M-v1.0-ONNX`) — adjust anything, then press **Save**. A **Local backend** block then appears at the top of the tab with a **Start** button, plus **Start automatically with caretaker** if you want it up whenever the web server boots.

Start pulls the image if needed (**about 2 GB the first time**, with progress shown), launches the container, waits for it to answer, and installs the two models you configured — that last step matters, because Speaches does *not* fetch models on demand and would otherwise return 404 on your first sentence.

The block only appears when the endpoint points at your own machine (`127.0.0.1`, `localhost`, `[::1]`): **the endpoint you configure is the source of truth, and the container is bound to match it.** caretaker parses the port out of your endpoint and never rewrites it or picks its own — so if that port is already taken, Docker says so, and you pick another by changing the port in the endpoint and saving again. For a remote speech server there is nothing local to manage, and the block stays hidden.

**Stop** stops the container and nothing else: the model cache is a named Docker volume that survives, so starting again is quick. **Delete** (two-step confirm) removes the container itself but keeps the downloaded models — reach for it when the backend misbehaves after you switch networks, since the container keeps the DNS of the network it was created on; press **Start** afterwards to recreate it. To reclaim the model cache too, use `docker` yourself: `docker volume rm caretaker-hf-hub-cache`.

**Or run it yourself.** `docker-compose.voice.yml` in the repo root does the same thing by hand; caretaker adopts an already-running `caretaker-speaches` container rather than fighting it:

```bash
docker compose -f docker-compose.voice.yml up -d
# Models are NOT fetched on demand — a request for one that is not installed returns 404.
curl -X POST http://127.0.0.1:8969/v1/models/Systran/faster-whisper-small
curl -X POST http://127.0.0.1:8969/v1/models/speaches-ai/Kokoro-82M-v1.0-ONNX
```

Pick a voice in the language you actually speak — `af_heart` is US English, so it will read Italian with an American accent. `GET /v1/audio/voices` lists every voice across the models you have installed, with its language.

caretaker holds `ttsVoice` as an opaque string and forwards it verbatim, so which voices exist is entirely the speech server's business (and, under it, the model's):

- **Kokoro** is one model carrying many voices, selected by the `voice` field — but it is trained predominantly on English and shares one phonemizer across languages, so its non-English voices (`if_sara`, `im_nicola` for Italian) keep an English inflection.
- **Piper** ships one voice per model, trained on that language alone. For Italian, set model `speaches-ai/piper-it_IT-paola-medium` with voice `paola`. `GET /v1/registry?task=text-to-speech` lists all 154 available models.

**Speaking Rate** multiplies the synthesis pace (clamped to 0.5–2, default 1) — worth raising because some
voices are simply slow: for one Italian sentence, Kokoro's `im_nicola` produced 43% more audio than Piper's
`paola`. Piper responds less to it than Kokoro, since there it stretches phoneme durations.

`faster-whisper-small` trades accuracy for speed; step up to a larger model if transcriptions come back approximate.

**Better Italian voices with Microsoft Edge Neural TTS.** Kokoro and Piper's Italian voices are functional but not natural. [openai-edge-tts](https://github.com/travisvn/openai-edge-tts) wraps Microsoft Edge's Neural voices (`it-IT-ElsaNeural`, `it-IT-DiegoNeural`, `it-IT-IsabellaNeural`, …) behind an OpenAI-compatible `POST /v1/audio/speech` — TTS only, no transcription, so it complements Speaches rather than replacing it. On the **Settings → Voice** tab, fill the top half as above (Speaches for transcription), then press **Use Microsoft Edge voices** next to the **Synthesis Endpoint** field — it fills `http://127.0.0.1:5050/v1`, model `tts-1`, voice `it-IT-ElsaNeural`. Press Save, then **Start** on the **Synthesis backend (edge-tts)** block that appears. The container is small (a few hundred MB) and needs no model-install step — it fetches voices from Microsoft's online service at runtime. Stop and Delete work per backend, so removing the edge-tts container does not touch Speaches or its model cache. The edge-tts container is GPL-3.0; caretaker talks to it over HTTP and redistributes none of its code, so this is arms-length use, not a derivative work.

**Built-in local voice (recommended for synthesis).** caretaker can speak with no container and no account: **Settings → Voice → Built-in voice** runs Kyutai's [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) inside caretaker itself, through ONNX. Pick a language (English, Italian, French, German, Spanish, Portuguese, Dutch) and press **Install**: caretaker downloads the ONNX runtime for your platform (~47 MB on Linux x64, from the npm registry, integrity-checked, no install scripts run) and that language's model (~170 MB, from the pinned [ONNX export](https://huggingface.co/Alias-Alias/pocket-3-3-0-tts-onnx), sha256-checked) into `~/.caretaker/voice/`. Every language offers the same eight voices (alba, azelma, cosette, eponine, fantine, javert, jean, marius). Speed adjustment does not apply to this engine. On a six-core desktop CPU it generates faster than real time and starts speaking in about a quarter of a second once warm. Delete removes a language; deleting the last one removes the runtime too. It is opt-in and verified on Linux; where the runtime cannot load, the block says so and the other engines remain. For transcription see below. Model weights: Kyutai, CC BY 4.0.

**Built-in transcription (no Docker at all).** Transcription can run inside caretaker too: **Settings → Voice → Transcription engine → Built-in** runs OpenAI's Whisper through the same ONNX runtime. Pick a size and press **Install**: **base** (~148 MB, recommended — on a six-core desktop CPU a short spoken turn comes back in under a second), **tiny** (~98 MB, faster but noticeably less accurate in Italian) or **small** (~327 MB, about as accurate as Speaches but ~2 s per turn, better suited to dictation). With the built-in voice and built-in transcription together — the **Built-in voice** preset sets both — voice mode needs no container and no external service. The recording is converted to 16 kHz in the browser and the language follows the Language field (Whisper detects it when unset). Weights: OpenAI Whisper (MIT), ONNX export by [onnx-community](https://huggingface.co/onnx-community/whisper-base).

**Streaming playback.** Every synthesis engine — built-in, Speaches, edge-tts — now starts playing as soon as the first audio arrives instead of after the whole reply has been synthesized. A **playback buffer** (Settings → Voice, default 500 ms) collects that much audio before speech starts, and again if it runs dry: raise it if speech stutters on a slower machine or endpoint, lower it for a quicker start. **Listen** uses the value in the form, so you can tune it before saving.

**Pronunciation dictionary.** Voices tend to read English technical terms with the conversation language's rules. The Voice tab has a per-language table of respellings (`pipeline` → `pàiplain`) applied before synthesis, whole words only, longest match first; only what is spoken changes, never the chat. Italian ships with a few common terms, other languages start empty. **Listen** plays a sample (or one row) with the unsaved form values, so you can tune a respelling by ear before saving. The built-in preset turns the dictionary on, the Microsoft Edge preset turns it off (those voices already pronounce English terms well).

### Desktop assistant (hands busy)

The desktop app can open straight onto a conversation from anywhere: press a global shortcut and caretaker comes to the front on a **new session with a chosen agent**, in voice conversation mode with the mic already open when voice is configured (otherwise the composer is focused and you type or dictate). Enable it in **Settings → Desktop**: pick the assistant agent and the shortcut (default `CommandOrControl+Shift+Space`).

On Linux under **Wayland** (e.g. recent GNOME) application-level global shortcuts do not fire. Bind this command to a key in your desktop environment instead (GNOME: Settings → Keyboard → Custom Shortcuts):

```bash
caretaker-desktop --assistant
```

It reaches the running app (single instance) and does exactly what the shortcut does.

**Switching project by voice.** Enable the `set_workspace` tool on the assistant agent (and `mcp__task__*` so it can list projects). Then say "switch to the backend project, then …": the agent picks the project, and the rest of that conversation works in the project's directory, with its `AGENTS.md` and project memories from the next turn. Each new activation starts again from the agent's own working directory. The switch needs a native agent — Claude Code and ACP agents have no caretaker tools.

### API access for other programs

The web server's REST routes (`/api/projects`, `/api/tasks/…`, the same ones the GUI uses) can be opened to scripts and other programs on a **second port that always requires a token**. It is off by default. In **Settings → API** set the port and create a token; the token is shown once and only its hash is stored (`~/.caretaker/api.json`). Clients send it on every request:

```bash
curl -H "Authorization: Bearer ctk_…" http://127.0.0.1:4000/api/projects
```

A missing or wrong token gets `401`. Revoking a token in the same tab takes effect at once.

The project and task routes are described by an **OpenAPI 3.1** document at `/api/openapi.json`, with an interactive explorer (Swagger UI) at `/api/docs`; use its **Authorize** button to enter the token. Both are served on either port and need no token, since they describe the routes and return no data. The explorer loads its assets from a CDN, so it needs network access; the JSON document does not, and can be imported into any OpenAPI tool.

- **The two ports have different jobs.** The main port (the GUI) is unchanged and has no authentication: keep it on loopback or behind an authenticating proxy. The API port serves only the REST routes — no GUI, no WebSocket, and not the token settings themselves — and asks for the token from every caller, local ones included. It is the one you can publish.
- **Plain HTTP.** The API port has no TLS. Across a network you do not trust, put a TLS-terminating proxy in front of it, or the token travels in clear.
- **A token is full access** to those routes: creating and deleting projects and tasks, and everything else the GUI can do over REST. Give one to programs you would let use the GUI.
- **Port and bind address.** The saved port is used by `caretaker-cli web` and by the desktop app, whose main port changes at every launch while this one stays fixed. `caretaker-cli web --api-port <n>` overrides the saved port. The API listens on the same address as the web server (`--host`, default `127.0.0.1`); pass `--api-host 0.0.0.0` to reach it from another machine.

### Remote orchestration

Caretaker's web server (including the desktop app) can register with a remote orchestrator over an outbound connection, poll it for REST commands against the project/task API, and report the results back. Because Caretaker initiates every connection, it works behind NAT and proxies without opening an inbound port.

Configure it in **Settings → Orchestration**: set an `https://` endpoint (or `http://` on loopback for local testing), a bearer token (encrypted at rest in `~/.caretaker/orchestrator.json`), and a poll interval (5–3600 s, default 15 s; it is the maximum wait — while Caretaker holds results not yet delivered it polls again at once, so a chain of commands does not wait an interval per step). Use **Test connection** to verify reachability and token validity before saving.

- **Ask me before applying changes (`approve`, default):** `GET` requests run immediately; `POST`, `PUT`, `PATCH`, and `DELETE` wait in the **Waiting for approval** inbox until you click **Approve** or **Reject** (`403`).
- **Apply automatically (`auto`):** every documented project/task route runs on arrival.

> **Trust statement:** In `auto` policy the orchestrator token grants the orchestrator the full project/task surface: it can create a project with `bootstrapCommands` (and `teardownCommands`) and activate a task, which is code execution on your machine. The `approve` policy is the user-side brake.

Try it locally with the built-in demo orchestrator:

```bash
caretaker-cli orchestrator-demo --token my-secret --port 4000
caretaker-cli web --port 3000
# In Settings → Orchestration: endpoint http://127.0.0.1:4000, token my-secret, Enable + Save
# Then enqueue a command using the instanceId shown by GET http://127.0.0.1:4000/instances:
curl -X POST http://127.0.0.1:4000/instances/<instanceId>/messages -H "Authorization: Bearer my-secret" -H "Content-Type: application/json" -d '{"method":"GET","path":"/api/projects"}'
```

See [docs/orchestration-protocol.md](docs/orchestration-protocol.md) for the Protocol v1 specification.

## Install


```bash
npm install -g @hyperwindmill/caretaker-cli
# or: pnpm add -g @hyperwindmill/caretaker-cli
```

Then run it:

```bash
caretaker-cli                          # launch the TUI
caretaker-cli web                      # local web GUI (http://127.0.0.1:3000)
caretaker-cli run "…" --agent <name>   # headless one-shot dispatch
caretaker-cli mcp                      # stdio MCP server: task/project tools for an external client
caretaker-cli config claude            # register the MCP server in your Claude Code (user scope)
```

Requires Node ≥ 22.12. Electron desktop and VSCode sidebar builds are attached to each [GitHub Release](https://github.com/Hyperwindmill/caretaker-cli/releases).

**Staying up to date.** When a newer release is published, the web GUI and the desktop app show a banner at the top with a **Download** button (the release page) and **Dismiss** (hides it until the next release). If a `caretaker-cli` on your `PATH` is older than the release, the banner also offers **Update CLI**, which runs `npm i -g @hyperwindmill/caretaker-cli@latest` for you (`pnpm add -g …` when you installed it with pnpm), and **Copy command**. With a system-wide Node that command may need admin rights; the banner then shows the error and you run it yourself. Restart open `caretaker-cli` sessions afterwards. The TUI prints one line under the logo instead. The check asks GitHub at most every 6 hours; set `"updateCheck": false` in `~/.caretaker/caretaker.json` to turn it off.

On first run: pick **Providers → New**, paste your base URL and key, save. Then **Agents → New**, choose a model, name the agent, set a working directory, pick your tools, write a system prompt, and start chatting.

## From source (development)

```bash
pnpm install
pnpm -F @hyperwindmill/caretaker-cli dev                          # launch the TUI
pnpm -F @hyperwindmill/caretaker-cli dev web                      # local web GUI (http://127.0.0.1:3000)
pnpm desktop:dev                                                 # Electron desktop app
CARETAKER_HOME=/tmp/ct pnpm -F @hyperwindmill/caretaker-cli dev   # isolated dev environment
```

```bash
pnpm build                                        # build every workspace package
pnpm test                                         # run every package's tests
pnpm -F @hyperwindmill/caretaker-cli test         # node test runner for the cli alone
pnpm -F @hyperwindmill/caretaker-cli typecheck    # tsc --noEmit
```

Package manager: **pnpm** (≥10). The repo is a pnpm workspaces monorepo; `npm install` / `package-lock.json` are not supported.

## Run the web GUI in Docker

`Dockerfile.web` serves `caretaker-cli web` on Node 24; `docker-compose.web.yml`
is the runnable reference (this is separate from the root `./Dockerfile`, which
is the per-project *task-isolation* image).

```bash
sudo mkdir -p /srv/caretaker /srv/workspaces
sudo chown "$(id -u):$(id -g)" /srv/caretaker /srv/workspaces
export DOCKER_GID=$(getent group docker | cut -d: -f3)
export CARETAKER_UID=$(id -u) CARETAKER_GID=$(id -g)
docker compose -f docker-compose.web.yml up -d --build
# open http://127.0.0.1:3000
```

If `/srv` isn't writable, override both the caretaker home and the workspaces
folder to a location you own — the volume paths are parameterized (`CARETAKER_DATA`
and `WORKSPACES_DIR`); the only hard rule is that each is `source == target`:

```bash
export CARETAKER_DATA=$HOME/.caretaker-docker  WORKSPACES_DIR=$HOME/workspaces
```

Three things make caretaker's own autonomous-task Docker isolation work from
inside the container:

- **Host Docker socket** (`-v /var/run/docker.sock:...` + `group_add` with your
  host `docker` gid): caretaker runs each task in a *sibling* container on the
  host daemon. Omit it and task Docker isolation is off; everything else works.
- **Two identical-path volumes** (`source == target`): the caretaker home
  (`/srv/caretaker`, also `CARETAKER_HOME`) holds all state including task
  worktrees, and the workspaces folder (`/srv/workspaces`) holds your project
  repos (put every project's working dir under it). caretaker mounts the worktree
  and git common dir into sibling containers with `-v <path>:<path>`, resolved by
  the host daemon — so both must be the *same absolute path* on host and in the
  container.
- **Loopback publish**: the web GUI port has no authentication, so it is bound
  to `127.0.0.1`. Front it with an authenticating reverse proxy to expose it.
- **API port (optional)**: to let other programs call the REST API, set an API
  port in **Settings → API** and publish that port too (e.g. `-p 4000:4000`).
  It requires a token on every request, so it does not need the proxy — see
  [API access for other programs](#api-access-for-other-programs).

## Built-in tools

Filesystem (sandboxed to the agent's working directory): `read_file`, `write`, `edit`, `multiedit`, `delete`, `move`, `glob`, `grep`. Rich readers: `read_document` (PDF / Word / Excel), `read_image`, `read_attachment`.

Network: `fetch`. Shell: `bash`.

Always-on (not configurable from the picker because it's pure introspection):

- `get_agent_context` — live token usage and context-window percentage. Read-only, no side effects.

Auto-injected by the resolver when their preconditions hold (so a fresh agent's opt-in surface isn't polluted by them):

- `list_skills`, `read_skill` — when the agent has at least one active plugin.
- `list_commands`, `invoke_command` — same gating as skills.
- MCP tools (`mcp__<id>__<tool>`) — resolved per-run from the agent's configured servers, including the `mcp__task__*` task tools.

Standard opt-in (tri-state in the agent's tool picker, like every other tool):

- `list_agents`, `invoke_agent` — sub-agent dispatch. `[x]` allowed or `[!]` confirm. `invoke_agent` is dual-mode (named + anonymous) — see _Sub-agent dispatch_.
- `set_workspace` — moves the current chat session into one of the configured projects for the rest of the session (or back to the agent's own directory with `agent_default: true`) (web GUI / desktop). See _Desktop assistant_.

## Layout

pnpm workspaces monorepo, five packages:

```
packages/cli/                the Caretaker CLI/TUI, headless `run`, and the Hono web server.
  src/
  ├── index.ts               entry: TUI render + boot-time plugin refresh + MCP shutdown
  ├── types.ts               (re-exports caretaker-types)
  ├── cli/                   subcommand router (commander): TUI default, `run`, `web`
  │   ├── run.ts               one-shot headless dispatch
  │   └── web/                 local Hono server + WebSocket bridge to the webview
  │       ├── server.ts            HTTP/WS routes, harness invocation, scheduler boot
  │       ├── scheduler.ts         tick loop, daemon lifecycle, public re-exports
  │       └── scheduler/           strategy pattern: heartbeat, telegram, task, task_review, locks, logs
  ├── store/                 atomic JSON writes + @morphql/store task/project DB
  ├── lib/                   AES-256-GCM encryption + task_git (worktree lifecycle)
  ├── harness/               loop, provider, prelude, context_files, runtime_info
  ├── harness/tools/         built-in tools (sandboxed) + registry + resolver
  ├── plugins/               source manager, fetchers (git/path), manifest, loader
  ├── mcp/                   client pool, server_manager, adapter to the tool registry
  ├── commands/              slash-command loader and expansion
  ├── agents/                sub-agent dispatch + plugin↔agent sync
  ├── tui/                   Ink screens: agents, providers, plugins, MCP, chat, scheduler
  └── session/               JSONL session store
packages/webview-ui/         shared React webview (used by both the web server and the VSCode sidebar)
packages/vscode-extension/   VSCode sidebar — embeds caretaker-cli as an ESM library
packages/desktop/            Electron wrapper that forks the web server (caretaker-desktop)
packages/types/              shared TypeScript definitions (caretaker-types)
```

## Contributing

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the workspace setup, dev loop, and the mandatory changeset policy, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Security

For the security model, non-goals, and how to report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[FSL-1.1-MIT](LICENSE) — the Functional Source License: the source is public and you may use, modify, and self-host it, but you may not use it to build a competing product or service. Two years after each release, that version converts to the MIT License. See [LICENSE](LICENSE) for the exact terms.

## Status

A personal project, kept prod-ready piece-by-piece — every shipped subsystem is complete in its scope rather than a half-done MVP. All packages are versioned together via [Changesets](https://github.com/changesets/changesets); see the git tags / releases for current versions.
