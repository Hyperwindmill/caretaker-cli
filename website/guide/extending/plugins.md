# Plugins, skills & commands

A plugin source is a git repository or a local folder. Add sources in **Settings → Plugins** (or in the TUI), then let each agent opt in to the plugins it should see. caretaker understands four layouts:

- a Claude Code **marketplace** (`.claude-plugin/marketplace.json`)
- a Claude Code **plugin** (`.claude-plugin/plugin.json`)
- a plugin made only for caretaker (`.caretaker-plugin/extensions.json` with a `name`)
- a plain folder of skills (every `**/SKILL.md`)

So the plugins you already use with Claude Code work here too.

## What a plugin can bring

- **Skills**: markdown instructions. The agent sees a list and loads a skill only when it needs it, through the `list_skills` and `read_skill` tools. You can also launch one yourself, see below.
- **Slash commands**: prompt templates. Arguments expand into `$1…$9` or `$ARGUMENTS`. The agent can call them too, with `list_commands` and `invoke_command`.
- **Agents**: extra agents that appear next to the ones you created.
- **MCP servers**: see [MCP servers](./mcp).
- **Extensions**: additions to caretaker's own interface, off until you turn them on. See [Extensions](./extensions).

The skill and command tools appear on an agent automatically, but only when it has at least one active plugin.

## Launch a command or a skill with `/`

Type `/` in the chat, in the web GUI, the desktop app, the VSCode sidebar or the TUI. A menu lists the commands and skills of the agent's active plugins and narrows down as you type. Choose with the arrows and press Enter or Tab (or click), add what you want to say after the name, and send:

```text
/brainstorming a tracker for small teams
```

A skill launched this way is loaded at once, without leaving the choice to the model. What you wrote after the name follows it, or takes the place of `$ARGUMENTS` if the skill has it. The chat shows the line you typed, not the text it stands for. When a command and a skill have the same name, the command wins.

Text that only looks like a command, such as a path, is sent as it is. The TUI reports an unknown name instead of sending it.

External agents do not use caretaker's plugins, and what you type after `/` reaches them unchanged. For an [ACP agent](../providers/acp#the-agent-s-own-commands) the menu lists the agent's own commands. For the [Claude Code](../providers/claude-code) provider it stays closed.

## Refresh and removal

Sources are refreshed from the settings screen. A refresh that fails keeps the last good version, so an outage never strips plugins from a running session. Agents and MCP servers that came from a plugin are removed together with it.

Private git sources can carry an access token, which is stored encrypted.
