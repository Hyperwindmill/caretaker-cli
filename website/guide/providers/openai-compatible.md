# OpenAI-compatible providers

Any endpoint that speaks the OpenAI chat-completions API works: hosted services, internal gateways, local model servers. Bring your own key.

## Add one

**Settings → Providers → Add Provider**, type **OpenAI-compatible endpoint**:

- **Name**: how agents refer to it
- **Endpoint**: the base URL, e.g. `http://localhost:11434/v1`
- **API key**: optional, stored encrypted

In the agent form, **Fetch** next to the model field reads the endpoint's `/v1/models` so you pick from what the server actually offers.

## How it runs

caretaker drives the conversation itself: it streams the completion over SSE, runs the tools the agent called, feeds back the results and continues until the agent is done or reaches its **max turns**. Everything in [Core concepts](../introduction/core-concepts) applies: the tool picker, the confirmation cards, plugins, MCP servers, the prelude.

Agents on other provider types ([ACP](./acp)) bring their own loop and tools instead.
