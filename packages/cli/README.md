# caretaker

**Hand your agents a task, not just a prompt.** caretaker plans it, works on it in its own git branch and has it reviewed before calling it done, with the models you choose.

- **Plan, develop, review.** A planner reads the code and writes the plan, a developer carries it out, a reviewer with a fresh context checks the branch. Each can be a different agent on a different model.
- **Isolated.** Every task of a git project has its own worktree and branch, and its shell can run in its own Docker container. Nothing reaches your main branch until you merge it.
- **Your models.** OpenAI, Anthropic, Grok, Gemini, OpenRouter, Ollama or any compatible server, or full agents such as Claude Code and Codex through ACP.
- **Not only code.** Chats with memory, canvases and voice, scheduled agents, Telegram and email.

Use it from the browser, the terminal, a desktop app or your editor. It runs on your machine, with your keys.

**Documentation: <https://hyperwindmill.github.io/caretaker-cli/>**

## Install

```bash
npm install -g @hyperwindmill/caretaker-cli
```

Requires Node 22.12 or newer.

## Usage

```bash
caretaker web             # the web app, with every feature, on http://127.0.0.1:3000
caretaker                 # the terminal app
caretaker run "…" --agent <name>   # headless run
```

State (providers, agents, sessions, plugins, MCP, scheduler) lives under `~/.caretaker/` (override with `CARETAKER_HOME`).

## License

[MIT](./LICENSE).

Source, issues, and full docs: <https://github.com/Hyperwindmill/caretaker-cli>
