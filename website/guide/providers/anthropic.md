# Anthropic API

Claude models with your own Anthropic API key, or any other server that speaks the Anthropic Messages API, such as Ollama. caretaker drives the conversation itself, as with [OpenAI-compatible providers](./openai-compatible): the tool picker, the confirmation cards, plugins, MCP servers and max turns all apply.

To use a Claude subscription instead of an API key, see [ACP agents](./acp).

## Add one

**Settings → Providers → Add Provider**, type **Anthropic API (Claude)**:

- **Name**: how agents refer to it
- **Endpoint**: `https://api.anthropic.com`, already filled in. For another server, its base URL, e.g. `https://ollama.com`
- **API key**: stored encrypted

In the agent form, **Fetch** next to the model field lists the models your key can use, when the server has such a list. Otherwise type the model's name.

## What it does

- **Prompt caching** is always on: at each step of a run the model reads the system prompt, the tools and the conversation so far from the cache, at a fraction of the price. Servers without caching ignore it.
- **Thinking** is shown in the chat as a summary. Claude models before 4.6 answer without it. How much the model reasons is chosen [in the chat](../introduction/conversations#reasoning-level).
- **Images** you attach, or that a tool returns, are sent as PNG, JPEG, GIF or WebP.
- When Claude declines a request, the run stops with its explanation.
