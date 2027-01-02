<p align="center">
  <img src="packages/cli/assets/caretaker.png" alt="caretaker" width="220" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@hyperwindmill/caretaker-cli"><img src="https://img.shields.io/npm/v/@hyperwindmill/caretaker-cli?color=1FA3E5&label=npm" alt="npm version" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="license" /></a>
</p>

# caretaker

**Hand your agents a task, not just a prompt.** caretaker plans it, works on it in its own git branch and has it reviewed before calling it done, with the models you choose.

- **Plan, develop, review.** A planner reads the code and writes the plan, a developer carries it out, a reviewer with a fresh context checks the branch. Each can be a different agent on a different model. With the review on, as it is by default, a task that does not pass is not marked as done.
- **Isolated.** Every task of a git project has its own worktree and branch, and its shell can run in its own Docker container. Nothing reaches your main branch until you merge it.
- **Your models.** OpenAI, Anthropic, Grok, Gemini, OpenRouter, Ollama or any compatible server, or full agents such as Claude Code and Codex through ACP.
- **You decide what runs.** A new agent can read files and your terminals and write canvases, nothing more. You allow its other tools one by one, and for those that ask first, a second model can answer in your place.
- **Not only code.** Chats with memory, canvases and voice, scheduled agents, Telegram and email.

You create _named agents_, each with its own instructions, tools and conversations, and use them from the browser, a desktop app, the terminal or your editor. It runs on your machine, with your keys, and keeps everything under `~/.caretaker/`. MIT licensed.

![A task with its checklist, plan, handoff and review](website/public/screenshots/task.png)

**📖 Documentation: <https://hyperwindmill.github.io/caretaker-cli/>** — guides for every feature, with screenshots.

## Surfaces

All of them share the same agents, providers, plugins and conversations under `~/.caretaker/`.

- **Web app** (`caretaker web`): the full feature set, including the scheduler, autonomous tasks, services, canvases and voice.
- **Desktop app**: the web app in its own window, with a tray icon. Installers on every [GitHub Release](https://github.com/Hyperwindmill/caretaker-cli/releases).
- **TUI** (`caretaker`): the terminal app.
- **VSCode sidebar**: chat and configuration inside the editor.
- **Zed and JetBrains IDEs** (`caretaker acp`, started by the editor): your agents in the editor's own agent panel.
- **Headless** (`caretaker run`): one-shot runs for scripts and CI.

Scheduled and autonomous work runs only while the web app or the desktop app is up. See [Surfaces](https://hyperwindmill.github.io/caretaker-cli/guide/introduction/surfaces).

**Need a ready-to-use orchestrator?** Check out [Caretaker Platform](https://github.com/Hyperwindmill/caretaker-platform), an open-source issue tracker that drives caretaker instances (and the task board) through the [remote orchestration protocol](https://hyperwindmill.github.io/caretaker-cli/guide/integrations/orchestration).

## Install


```bash
npm install -g @hyperwindmill/caretaker-cli
# or: pnpm add -g @hyperwindmill/caretaker-cli
```

Then run it:

```bash
caretaker                          # launch the TUI
caretaker web                      # local web GUI (http://127.0.0.1:3000)
caretaker run "…" --agent <name>   # headless one-shot dispatch
caretaker mcp                      # stdio MCP server: task/project tools for an external client
caretaker config claude            # register the MCP server in your Claude Code (user scope)
caretaker config zed               # add your agents to the Zed editor's agent panel
caretaker config jetbrains         # add your agents to the AI chat of your JetBrains IDEs
```

Requires Node ≥ 22.12. Electron desktop and VSCode sidebar builds are attached to each [GitHub Release](https://github.com/Hyperwindmill/caretaker-cli/releases).

**Staying up to date.** When a newer release is published, the web GUI and the desktop app show a banner at the top with a **Download** button (the release page) and **Dismiss** (hides it until the next release). If a `caretaker` on your `PATH` is older than the release, the banner also offers **Update CLI**, which runs `npm i -g @hyperwindmill/caretaker-cli@latest` for you (`pnpm add -g …` when you installed it with pnpm), and **Copy command**. With a system-wide Node that command may need admin rights; the banner then shows the error and you run it yourself. Restart open `caretaker` sessions afterwards. The TUI prints one line under the logo instead. The check asks GitHub at most every 6 hours; set `"updateCheck": false` in `~/.caretaker/caretaker.json` to turn it off.

On first run: pick **Providers → + Add Provider**, pick the type, paste your key (and the base URL, when it is not there already), save. Then **Agents → + Add Agent**, choose a model, name the agent, set a folder, pick your tools, write a system prompt, and start chatting.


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


## Layout

pnpm workspaces monorepo, six packages plus the documentation site (`website/`):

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
packages/protocol/           orchestration protocol, task API description and phase rules (@hyperwindmill/caretaker-protocol, MIT)
```

## Contributing

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the workspace setup, dev loop, and the mandatory changeset policy, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Security

For the security model, non-goals, and how to report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Releases up to 0.47.0 were published under FSL-1.1-MIT, which still applies to those versions as published.

Caretaker is an independent project, not affiliated with, endorsed or sponsored by Anthropic or any other company named in this README. Claude and Claude Code are trademarks of Anthropic, PBC; all other product names and brands are the property of their respective owners.

## Status

A personal project, kept prod-ready piece-by-piece — every shipped subsystem is complete in its scope rather than a half-done MVP. All packages are versioned together via [Changesets](https://github.com/changesets/changesets); see the git tags / releases for current versions.
