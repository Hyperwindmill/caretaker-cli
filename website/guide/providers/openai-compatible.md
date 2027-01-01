# OpenAI-compatible providers

Any endpoint that speaks the OpenAI chat-completions API works: hosted services, internal gateways, local model servers. Bring your own key.

## Add one

**Settings → Providers → Add Provider**, type **OpenAI-compatible endpoint**:

- **Name**: how agents refer to it
- **Endpoint**: the base URL, e.g. `http://localhost:11434`; a final `/v1` makes no difference
- **API key**: optional, stored encrypted

In the agent form, **Fetch** next to the model field reads the endpoint's `/v1/models` so you pick from what the server actually offers.

## Gemini

For Google's Gemini models, choose type **Gemini (Google)**: Google's endpoint is already filled in. The API key comes from Google AI Studio.

::: warning
Gemini support follows Google's documentation and has not been tried with a real key yet. If something does not work, please [open an issue](https://github.com/Hyperwindmill/caretaker-cli/issues).
:::

## OpenRouter

Choose type **OpenRouter**: its endpoint is already filled in, and one key reaches the models of many companies. While a run goes on, caretaker gives the models back their reasoning, so that they continue from it after each tool call. With Claude models it also asks for prompt caching.

Not every model there can use tools: an agent needs one that does.

::: warning
OpenRouter support follows its documentation and has not been tried with a real key yet. If something does not work, please [open an issue](https://github.com/Hyperwindmill/caretaker-cli/issues).
:::

## How it runs

caretaker drives the conversation itself: it streams the completion over SSE, runs the tools the agent called, feeds back the results and continues until the agent is done or reaches its **max turns**. Everything in [Core concepts](../introduction/core-concepts) applies: the tool picker, the confirmation cards, plugins, MCP servers, the prelude.

When something goes wrong on the way:

- **The provider is busy** (rate limit, overload, server error): caretaker tries again up to three times, waiting as long as the provider asks, up to a minute.
- **The connection closes halfway**: the run stops with an error, and no tool of the unfinished answer is run.
- **The answer reaches the model's output limit**: it ends with a note that says so. A tool call cut at that point is not run, and the model is told.
- **The model goes round in circles**: when it keeps writing the same text, the same reasoning or the same piece of a command, caretaker stops it and says so; the repeated part is not kept in the conversation. The same happens when it makes the same call 20 times in a row with the same result. In a [task](../autonomous/projects-and-tasks) it counts as a cycle without progress. Some models do this more at their highest reasoning level, which may be the one they use on **Automatic**: try a [lower one](../introduction/conversations#reasoning-level).

OpenAI's own models and Grok have provider types of their own, [OpenAI and Grok](./openai-responses), and so do Claude models, the [Anthropic API](./anthropic), with the same loop and the same tools. Agents on [ACP](./acp) providers bring their own loop and tools instead.
