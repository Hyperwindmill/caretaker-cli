# Use from JetBrains IDEs

The AI chat of IntelliJ IDEA, PyCharm, WebStorm and the other JetBrains IDEs accepts agents that speak the [Agent Client Protocol](https://agentclientprotocol.com). With `caretaker acp` your caretaker agents can be used there, with their providers, tools, plugins and MCP servers.

::: warning Experimental
This is a first version. See [JetBrains' own page](https://www.jetbrains.com/help/ai-assistant/acp.html) for the editor's side.
:::

## Set it up

You need version 2025.3 or later of the IDE with the AI Assistant plugin. A JetBrains AI subscription is not required. Install the [command line version](../introduction/getting-started) of caretaker, then:

```bash
caretaker config jetbrains
```

It adds caretaker to `~/.jetbrains/acp.json`, the file the IDEs read, and leaves the rest of it as it is. If caretaker is already there, it changes nothing. If you use a custom `CARETAKER_HOME`, run it with that variable set and it is written too. Or by hand, with full paths (`which node`, `which caretaker`):

```json
{
  "agent_servers": {
    "caretaker": { "command": "/path/to/node", "args": ["/path/to/caretaker", "acp"] }
  }
}
```

Open **AI Chat** and choose **caretaker** from the list of agents. If it is not there, restart the IDE.

With no agent to talk to yet, the IDE offers **Set up caretaker**, which opens caretaker's settings in your browser. Add a provider, create an agent and press **Done**, then go back to the chat. This needs a browser on the computer the agent runs on: without one, run `caretaker` in a terminal there and add them from its menu.

The entry holds the full path of Node. If you later move to another Node version and the agent no longer starts, remove the entry and run the command again.

## How it works

As in Zed: [how it works](./zed#how-it-works) and [limits](./zed#limits) are the same. JetBrains does not support these agents inside WSL.
