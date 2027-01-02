# ACP agents

The [Agent Client Protocol](https://agentclientprotocol.com) (ACP) lets caretaker drive a complete coding agent, such as Claude, Codex, Gemini CLI or goose, as a provider. caretaker starts the agent's server process and talks to it over stdio. The agent keeps its own tools, its own loop and its own login. caretaker supplies the conversation, the project context, the permission prompts and, for autonomous tasks, the task tools.

![Adding an ACP provider from the registry](/screenshots/provider-acp.png)

## Add one

**Settings → Providers → Add Provider**, type **External agent (ACP)**, then pick the agent from the list, which comes from the official ACP registry:

- **npx / uvx presets** (Claude Agent, Codex, …) fill in the command and arguments. They work as they are, given Node 18 or newer for npx presets, or `uv` for uvx ones.
- **Binary agents** (Google Antigravity, Cursor, goose, …) get an **Install** button that downloads the release, checks its checksum and installs it under `~/.caretaker/acp/`. On Linux, `.zip` releases need `unzip`.
- **Custom (manual command)** runs any ACP agent that is not in the registry, including a local development build.

When you edit a saved provider, the form shows the agent it runs, with the saved command. For a binary agent it also says which version is installed, and the button becomes **Update** when the registry has another one.

## Updating

A provider added from the registry stays on the version it was added with, so a new one never arrives by surprise. When the registry has a newer version, the list in **Settings → Providers** says so on the provider, with an **Update** button that changes the version and nothing else: your own arguments and environment variables stay. Chats that are open use the new version from their next message.

An old version can be why a new model is missing from the agent's list: update the agent, then press **Fetch** again next to the model.

Nothing is said for a provider without a fixed version (no version in the arguments, or `@latest`), for a command of your own, or when `updateCheck` is `false` in `caretaker.json`.

On an agent that uses an ACP provider you can set a **session mode** to pin one of the modes the agent offers, for example `acceptEdits`.

## The model

Leave the agent's **Model** empty and the ACP agent uses its own. To choose another, press **Fetch** next to the field: caretaker starts the agent, asks which models it offers and shows them in a list, with the one it uses on its own on top. No message is sent, so it costs no tokens. The agent must be logged in, and some agents do not say which models they have.

The model you choose is used everywhere: chats, tasks, services and the supervisor. In a chat that is already open it counts from the next message. A name the agent does not know is ignored, and the chat says so. Each answer shows the model the agent says it is using.

## The reasoning level

Some agents let you choose how much the model reasons before it answers. The chat then has a **Reasoning** menu under the message box, with the levels the agent declares for the model in use: see [Conversations](../introduction/conversations#reasoning-level). With an agent you have never used it appears after the first message, because only then does the agent say its levels; later chats show it at once. Pressing **Fetch** in the agent's settings reads them too, and there you can choose the agent's [default level](../introduction/conversations#an-agent-s-default-level).

## Logging in

Credentials belong to the agent, never to caretaker. When the agent says it needs a login, an interactive chat starts the agent's own default method (for Antigravity, a Google sign-in page in your browser) and retries once it is done. Scheduled and autonomous runs never start a login: run one interactive chat with that agent first, or log in with the agent's own CLI.

## Permissions

An ACP agent asks before it does something it considers sensitive. In a chat, every such request becomes a confirmation card (**Run once**, **Always (this chat)**, **Reject**), or goes to the [supervisor](../introduction/supervisor#with-acp-agents-and-claude) when you turned it on. caretaker's own tool picker does not apply, because the agent's tools are its own. Unattended runs (scheduler, autonomous tasks) answer the requests automatically, unless the supervisor is on [for tasks](../introduction/supervisor#in-autonomous-tasks), and the planning phase of a task automatically refuses anything that would modify files or run commands, except simple commands that only read, such as `ls` or `grep` (with [SDD mode](../autonomous/projects-and-tasks#three-roles), edits to markdown files are allowed).

## Images and files

Images you attach (PNG, JPEG, GIF or WebP) are sent to the agents that accept them. For an agent that does not, or for another image format, the answer starts with a line that says so, and the agent gets the path of the file instead. Other files, such as a PDF, always go as a path, which the agent opens with its own tools; it may ask your permission first, because the file is outside the project.

## Canvas

With the agent's **Canvas** setting on, it can show plans, reports and pages in a panel beside the chat. The setting has the same Off, Allow and Ask as caretaker's own tools, and it is off by default. See [Canvas](../introduction/canvas).

The **Terminal** setting works the same way: with it on, the agent can read the [terminals](../introduction/terminal) you open beside the chat.

## The agent's own commands

Type `/` in the chat to choose among the commands the agent offers, such as `/compact` or `/review`. The agent sends the list when its session starts, which is after your first message, so a new chat shows the last list this agent sent in the same folder, or in any other if it was never used there. The very first time, or with an agent that sends no list, the menu stays closed and you can still type the command.

## In autonomous tasks

ACP agents can be developer, planner or reviewer of a task. When a task runs in a Docker container, caretaker refuses the agent's own command execution and gives it a `run_command` tool bound to the container instead. caretaker switches the agent to a mode that asks before running commands, whatever mode you chose for it. This works only with agents that have such a mode, which is why an agent that runs commands without asking is not suitable for Docker-isolated tasks.
