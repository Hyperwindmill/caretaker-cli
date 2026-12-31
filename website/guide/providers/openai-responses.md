# OpenAI and Grok

OpenAI models and Grok models with your own API key, through the Responses API. OpenAI's newest models accept tools only there, and xAI recommends it for Grok. caretaker drives the conversation itself, as with [OpenAI-compatible providers](./openai-compatible): the tool picker, the confirmation cards, plugins, MCP servers and max turns all apply.

For other services and local servers that say they are OpenAI-compatible, use the [OpenAI-compatible](./openai-compatible) type: many of them do not have this API.

## Add one

**Settings → Providers → Add Provider**, type **OpenAI** or **Grok (xAI)**:

- **Name**: how agents refer to it
- **Endpoint**: already filled in, `https://api.openai.com` or `https://api.grok.com`
- **API key**: stored encrypted

In the agent form, **Fetch** next to the model field lists the models your key can use. The list can also hold models that do not chat, such as those for images or audio.

::: warning
Grok support follows xAI's documentation and has not been tried with a real key yet. If something does not work, please [open an issue](https://github.com/Hyperwindmill/caretaker-cli/issues).
:::

## What it does

- **Reasoning** is shown in the chat as a summary. OpenAI may ask you to verify your organization first; until then, the model answers without showing it. How much the model reasons is chosen [in the chat](../introduction/conversations#reasoning-level).
- **Prompt caching** is on: the model reads what it has already seen at a fraction of the price.
- **Nothing is stored for later on the provider's side**: caretaker asks for that at each request, and sends the whole conversation itself.
- **Images** you attach, or that a tool returns, are sent to the model.

## Moving from the OpenAI-compatible type

The type of a provider cannot be changed. Add a new provider of type **OpenAI** or **Grok (xAI)**, then pick it in your agents.
