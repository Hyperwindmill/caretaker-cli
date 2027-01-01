# Security Policy

Caretaker is a bring-your-own-key, multi-surface AI agent harness. It runs
agents that you configure, with the tools, plugins, and MCP servers you
enable, using API keys you supply, entirely on your own machine. This document
explains how to report a vulnerability and — just as importantly — what the
project does and does not defend against, so you can operate it safely.

## Reporting a Vulnerability

Please report security issues **privately**. Do not open a public GitHub issue
for a vulnerability — public disclosure before a fix is available puts other
users at risk.

Two private channels are available:

- **GitHub Security Advisories** (preferred):
  <https://github.com/Hyperwindmill/caretaker-cli/security/advisories/new>
- **Email**: hyperwindmill@gmail.com

Please include enough detail to reproduce the issue: affected version, surface
(web server, desktop app, TUI, VSCode sidebar, `caretaker acp` or headless
`run`), configuration, and a
minimal set of steps or a proof of concept.

This is a small personal project, so acknowledgement is **best-effort**. We aim
to confirm receipt within a few days and will keep you updated as we
investigate. We appreciate coordinated disclosure and will credit reporters who
want it once a fix ships.

## Supported Versions

Only the [latest release](https://github.com/Hyperwindmill/caretaker-cli/releases/latest)
receives security fixes. There are no backports: if you are behind, upgrading to
the newest release is the fix.

## Security Model & Non-Goals

Caretaker is a tool for running agents you trust, on your behalf, on your own
hardware. Its protections are designed to prevent everyday accidents, not to
contain an adversary. Understanding that distinction is essential to using it
safely.

### Agents run with your privileges

Agents execute tools — shell (`bash`), filesystem reads and writes, network
`fetch`, MCP server calls — as the **same operating-system user that launched
Caretaker**, with that user's full privileges. By default there is no OS-level
sandbox, container, or privilege drop: an agent can do anything you can do at a
terminal. The one exception is the optional Docker isolation of autonomous tasks
and chats, described below.

Because of this, **you are responsible for which tools, plugins, and MCP
servers you enable for each agent**. New agents start with at most two permissions, reading
files and writing canvases, and you opt in to the rest one at a time; plugins are pulled from git repositories or local paths
that you add. Treat a plugin or MCP server the way you would treat any code you
are about to run on your machine: only enable sources you trust, and give each
agent the narrowest toolset it needs. External agents (ACP, Claude Code) bring
their own tools and permission model, which Caretaker's tool picker does not
control.

### Docker isolation covers the shell, not the whole agent

A project can name a Docker image. Each of its autonomous tasks then gets its own
container, and the agent's shell commands run inside it, as your user. See
[Docker isolation](https://hyperwindmill.github.io/caretaker-cli/guide/autonomous/docker).
Know what it leaves out:

- It is **off** until you set an image, and a project's applies to its autonomous
  tasks. Chats have a switch of their own, in the agent's settings, for the web
  and desktop chats of native agents. `caretaker run --docker-container` does the same for one run.
- Only shell commands are contained. File tools, `fetch` and MCP servers still
  run on the host.
- The task's worktree **and the repository's git data** are mounted writable. A
  chat's container sees the chat's folder and the agent's, with the repository's
  git configuration read-only.
- The container has Docker's default network access, which includes services that
  your machine offers on all its addresses. Caretaker's own web port has no
  authentication: keep it on `127.0.0.1`, or a container reaches it without going
  through the proxy you put in front.

It keeps a build or a test run from touching the rest of your machine. It is not
designed to hold a hostile agent.

If you run Caretaker itself from `docker-compose.web.yml`, the host's Docker
socket is mounted so that it can start those containers. Whoever controls that
socket controls the host: remove the mount if you do not need task isolation.

### The filesystem sandbox is a soft jail, not a boundary

The filesystem tools (`harness/tools/sandbox.ts`) reject paths outside the
working directory and the agent's own folder, and `write` enforces
read-before-write. This is a **convenience guardrail** that stops the boring,
common accidents — an agent wandering into your home directory or clobbering an
unrelated file. Symbolic links that lead outside are refused as well. It is
**not** an adversarial security boundary: a link changed between the check and
the use gets through. It does not constrain the `bash` tool, which can reach
anywhere your user account can, and it should not be relied on to contain
untrusted or actively hostile input.

### The confirm gate is a guardrail, not a sandbox

Tools can be set to `[!]` (confirm-each-call), which prompts you before every
invocation with _Run once_, _Always (this session)_, or _Reject_. This puts a
human in the loop for sensitive actions, and "Always" resets on restart. It is a
**deliberate speed bump**, not a containment mechanism — it depends on you
reading each prompt and deciding correctly. Unattended runs (autonomous tasks,
scheduled services, Telegram) auto-approve tool calls by default, so the confirm
gate provides no protection there unless you turn the supervisor on for them.

### The supervisor is a model, not a guarantee

With the [supervisor](https://hyperwindmill.github.io/caretaker-cli/guide/introduction/supervisor)
on, a second model answers the confirmations in your place; in unattended runs,
what it does not approve does not run. It is not shown what the agent writes nor
what the tools return, which makes it harder to mislead, but it can still be
wrong. It is off by default. Use it to save clicks, not to make an unsafe agent
safe.

### Secrets at rest

These are encrypted at rest with **AES-256-GCM** (`lib/encryption.ts`): plugin
source tokens, the HTTP headers and OAuth credentials of MCP servers, Telegram
bot tokens, email passwords, project repository tokens, voice API keys and the
remote orchestration token. Tokens for the API port are stored only as hashes.

These are **not** encrypted: your providers' API keys and the environment
variables of stdio MCP servers, like the rest of the configuration and your
conversations. They are plain files under `~/.caretaker/`; protect that directory
with normal filesystem permissions.

The encryption key is a file in the same directory, readable only by you (mode
`0600`), unless you supply it in the `ENCRYPTION_KEY` environment variable. Note
the implication: the key lives next to the data it protects, so this defends
against casual disclosure (a config file pasted into a chat, a backup skimmed for
tokens) — **not** against an attacker who already has read access to your user
account, who can read both the key and the ciphertext.

### Telegram's only access boundary is the chat whitelist

The Telegram service polls for incoming messages and routes them to an agent as
an interactive conversation. Its **only** access control is the optional
**Allowed Chat IDs** whitelist. Without it, **anyone who finds the bot on Telegram
can write to it and drive every tool the agent has enabled** — including `bash`
and filesystem writes — with your privileges. Always set the whitelist, and treat
the bot token as a high-value secret. The service only runs while the web server
or the desktop app is up.

### The web port has no authentication

The web GUI binds `127.0.0.1` by default and asks nobody for a password: who can
reach the port can use your agents. Requests that a browser sends on behalf of
other web sites are refused, which protects you while you browse; it does not
protect a port opened to a network. To reach it from elsewhere, put an
authenticating reverse proxy in front.

The optional API port requires a bearer token on every request, and a token gives
full access. It speaks plain HTTP: across a network you do not trust, put it
behind a TLS-terminating proxy, or the token travels in clear.

### Out of scope

The following are explicitly **not** goals of the current design:

- Containing malicious agents, prompts, plugins, or MCP servers.
- Protecting data from an attacker who already has access to your OS user
  account or the `~/.caretaker/` directory.
- Protecting an agent from instructions hidden in what it reads: web pages,
  mail, files, comments on a pull request. Give an agent that reads such things
  only the tools it needs.
- Auditing or vetting third-party plugins and MCP servers you choose to add.
- Serving the web GUI to untrusted networks.

If you need adversarial isolation, run Caretaker inside a VM or container that
you control, as an unprivileged user, with only the tools and network access
that agent actually requires.
