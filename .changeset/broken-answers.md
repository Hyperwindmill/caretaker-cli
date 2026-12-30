---
"@hyperwindmill/caretaker-cli": patch
---

Answers that arrive broken no longer pass for good ones, with every API provider. A tool call whose arguments were cut off is not run: before, it ran with empty arguments. A connection closed halfway stops the run with an error, and an answer that reaches the output limit says so. Rate limits, overloads and server errors are retried up to three times. Conversations with interrupted tool calls, repeated call ids or images from parallel tools are sent in the order the providers accept. With the Anthropic API, MCP tool names with characters it refuses now work, and a `<think>` tag quoted in an answer stays in the text.
