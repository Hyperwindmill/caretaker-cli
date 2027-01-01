---
"@hyperwindmill/caretaker-cli": minor
"caretaker-vscode": minor
---

The context percentage of a chat is right in more cases. Reasoning tokens are no longer counted twice. External agents (ACP) show what they report of their own context instead of the sum of a turn's requests, and nothing when they report nothing. The size of the window is asked of the server that runs the model (Anthropic, OpenRouter, Ollama with the size it actually loaded, vLLM and others), then looked up on models.dev for that provider. The bar also moves while the agent works, and `get_agent_context` gives the percentage of the context, not of the whole run.
