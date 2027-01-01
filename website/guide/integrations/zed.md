# Use from Zed

`caretaker acp` lets an editor that speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP) use your caretaker agents in its own agent panel, with their providers, tools, plugins and MCP servers. It was tried with Zed and with [JetBrains IDEs](./jetbrains); other ACP editors should work the same way.

![A caretaker agent in Zed's agent panel, asking before it edits a file](/screenshots/zed.png)

::: warning Experimental
This is a first version. What it does not do yet is listed below.
:::

## Set it up

Install the [command line version](../introduction/getting-started), then:

```bash
caretaker config zed
```

It adds caretaker to Zed's `settings.json` and leaves your other settings and comments as they are. Running it again changes nothing. If you use a custom `CARETAKER_HOME`, run it with that variable set and it is written too. Or by hand:

```json
{
  "agent_servers": {
    "caretaker": { "type": "custom", "command": "caretaker", "args": ["acp"] }
  }
}
```

Open the agent panel and start a new **caretaker** thread. If you wrote the entry by hand and Zed cannot find the command, write its full path (`which caretaker`). If your agents are not in `~/.caretaker`, add `"env": { "CARETAKER_HOME": "/path" }`.

### The first time

With no agent to talk to yet, Zed shows **Set up caretaker**. It runs `caretaker acp --setup` in a terminal, which opens caretaker's settings in your browser. Add a provider, create an agent and press **Done**: the thread in Zed is ready, with nothing to restart. If the browser does not open, the address is in the terminal.

Without a browser (over SSH, or on Linux with no graphical display) the same command opens caretaker's [terminal interface](../reference/cli) instead: add a provider, then an agent, and choose **Quit**. With a browser you can still switch to it: type `t` in the terminal and press Enter.

This works while the web or desktop app is running too. The setup page only changes settings: it starts no services and no tasks. To change your agents later, use the web or desktop app.

## How it works

- **Agent.** Choose it from the selector next to the send button, before the first message: a conversation belongs to one agent. `"args": ["acp", "--agent", "Reviewer"]` changes the one new threads start with.
- **Directory.** The agent works in the project open in the editor, not in its own [folder](../introduction/core-concepts#the-agent-s-folder), which it still reaches.
- **Permissions.** Tools set to *Ask* in caretaker ask in the editor, showing the change an edit would make. Tools set to *Allow* run at once. *Always allow* lasts for the conversation, until the editor closes.
- **Supervisor.** The other selector says who answers those questions: **Ask me**, or **Supervisor**, where a [second model](../introduction/supervisor) lets run what is clearly part of your request and leaves you the rest, with its reason. In Zed, `Shift+Tab` switches between the two. The choice is of the conversation; a new one starts from the agent's setting in caretaker, but Zed remembers your last choice and applies it again.
- **Reasoning.** With a model that has [reasoning levels](../introduction/conversations#reasoning-level), another selector chooses how much it reasons, from the next message on. A new conversation starts from the agent's default, but Zed remembers your last choice and applies it again; with a model that does not have that level, the agent works on automatic.
- **Commands.** Typing `/` lists the commands and skills of the agent's plugins, and `/compact`, which shortens [a long conversation](../introduction/conversations#long-conversations) for the model.
- **Conversations.** They are saved with the others: reopen them from Zed, or find them in the web app under the same agent.

Changes made to an agent in caretaker apply from the next message.

## Limits

- The agent reads files from disk, so it does not see changes you have not saved.
- The MCP servers configured in the editor are not passed on to the agent. Add them [in caretaker](../extending/mcp).
- Extensions, voice, projects and tasks stay in the web and desktop app. Settings are changed there or in the TUI.
