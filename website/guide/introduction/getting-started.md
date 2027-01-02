# Getting started

caretaker is a harness for AI agents that runs on your machine. You create named agents, give each one a model, a folder and the tools it may use, and talk to them from a terminal app, a local web app, a desktop app or a VSCode sidebar, or from your editor's own agent panel. You bring your own API keys. Everything it stores lives under `~/.caretaker/`.

## Install

The CLI ships on npm and needs Node 22.12 or newer:

```bash
npm install -g @hyperwindmill/caretaker-cli
# or
pnpm add -g @hyperwindmill/caretaker-cli
```

Then pick a surface:

```bash
caretaker                          # terminal app (TUI)
caretaker web                      # local web app on http://127.0.0.1:3000
caretaker run "…" --agent <name>   # one-shot, headless
```

The command was called `caretaker-cli` up to 0.49. That name still works and runs the same program, so existing scripts and MCP configurations need no change. If npm refuses the install with `EEXIST` because another program already owns the `caretaker` command, remove that program first (`npm ls -g` lists what npm installed).

The **desktop app** (Linux `.deb`, Windows installer) and the **VSCode extension** (`.vsix`) are attached to every [GitHub Release](https://github.com/Hyperwindmill/caretaker-cli/releases). The desktop app is the web app in its own window, with a tray icon. On a Mac, [install the web app from the browser](./surfaces#install-it-from-the-browser) instead. See [Surfaces](./surfaces) for what each one can do.

To talk to your agents from **Zed** or a **JetBrains IDE**, run `caretaker config zed` or `caretaker config jetbrains`. See [Use from Zed](../integrations/zed) and [Use from JetBrains IDEs](../integrations/jetbrains).

## Your first agent

1. Open **Settings → Providers → Add Provider**. For [OpenAI, Grok](../providers/openai-responses), [Anthropic](../providers/anthropic), [Gemini or OpenRouter](../providers/openai-compatible) the address is already there: paste the API key and save. For any other OpenAI-compatible endpoint, a local model server included, paste its base URL too. For an agent such as Claude or Codex, with its own login, pick **External agent (ACP)** (see [ACP agents](../providers/acp)).
2. Open **Settings → Agents → + Add Agent**. Name the agent, choose the provider and a model (**Fetch** lists the models the endpoint offers), set a folder (where it works unless you choose another place), tick the tools it may use, write a system prompt.
3. Go back to **Chat**, choose the folder to work in and the agent above the message box, and start talking.

A new agent can only read files and your terminals, and write canvases, until you turn on other tools. That is on purpose: see [Core concepts](./core-concepts). How chats are kept and followed is in [Conversations](./conversations).

## Theme

The web app and the desktop app can be light or dark. **Settings → General** picks the theme, and the change is immediate. **Automatic**, the default, follows your system, also when it changes during the day. Canvases follow the theme too, unless the agent gave them fixed colours. The VSCode sidebar uses the editor's own theme.

## Language

The web app, the desktop app and the VSCode sidebar are in English and Italian. **Settings → General** picks the language, and the change is immediate. **Automatic** follows your browser, or VSCode's display language in its sidebar. The desktop app's tray menu and the messages of the Telegram bot itself use the language you pick there, and English while it is on Automatic.

The setting does not change what agents write: they answer in the language you write to them. The terminal interface, the logs and the API stay in English.

## Staying up to date

When a newer release is out, the web and desktop apps show a banner with **Download** and **Dismiss**. If the `caretaker` on your `PATH` is older, the banner also offers **Update CLI**, which runs the npm (or pnpm) global install for you, and **Copy command**. The TUI prints one line under its logo instead. The check asks GitHub at most every 6 hours; set `"updateCheck": false` in `~/.caretaker/caretaker.json` to turn it off.

## Run the web app in Docker

`Dockerfile.web` and `docker-compose.web.yml` in the repository run `caretaker web` in a container:

```bash
sudo mkdir -p /srv/caretaker /srv/workspaces
sudo chown "$(id -u):$(id -g)" /srv/caretaker /srv/workspaces
export DOCKER_GID=$(getent group docker | cut -d: -f3)
export CARETAKER_UID=$(id -u) CARETAKER_GID=$(id -g)
docker compose -f docker-compose.web.yml up -d --build
# open http://127.0.0.1:3000
```

If `/srv` is not writable, point `CARETAKER_DATA` and `WORKSPACES_DIR` at folders you own. Five things to know:

- **The Docker socket is optional.** Mount it (with your host `docker` group id) and caretaker can run each autonomous task in a sibling container on the host. Leave it out and only that isolation is off.
- **Both volumes keep the same path inside and outside** (`source == target`): the caretaker home holds task worktrees, the workspaces folder holds your project repositories. Sibling containers mount them by absolute path, so the paths must match on both sides.
- **The web port has no authentication**, so it is published on `127.0.0.1` only. Put an authenticating reverse proxy in front of it to expose it.
- **Opening it by domain name over plain `http`** (behind a VPN, for example) needs `CARETAKER_ALLOWED_HOSTS=care.example.com`, or it answers `403`. An IP address needs nothing. See [`web`](../reference/cli#web).
- **The API port is separate.** To let other programs call the REST API, set an API port in **Settings → API** and publish it too. It asks for a token on every request. See [REST API & tokens](../integrations/api).

## From source

```bash
pnpm install
pnpm -F @hyperwindmill/caretaker-cli dev        # TUI
pnpm -F @hyperwindmill/caretaker-cli dev web    # web app
pnpm desktop:dev                                # desktop app
```

`CARETAKER_HOME=/tmp/ct pnpm -F @hyperwindmill/caretaker-cli dev` gives you an isolated environment: every file caretaker writes goes under that folder instead of `~/.caretaker/`.
