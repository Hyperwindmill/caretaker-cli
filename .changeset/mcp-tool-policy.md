---
'@hyperwindmill/caretaker-cli': minor
---

MCP server tools now follow the same off / allow / ask policy as every other tool. In the agent's tool picker each enabled MCP server has its own group with an "All tools" entry and its tools listed live, so you can enable single tools or ask for confirmation before each call. Agents that already had a server ticked keep all its tools (shown as "All tools: Allow"). The web and desktop tool picker is now a multi-column grid with the name and its Off / Allow / Ask control side by side, a filter and bulk buttons, and no inner scroll box. Also fixes "ask first" on the task and email tool namespaces, which never asked.
