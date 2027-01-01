---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
"caretaker-types": minor
---

Chats in Docker, off by default, in the settings of an agent: its commands run in a container, one for each chat, that sees only the chat's folder and the agent's own. It takes the project's image, or the agent's; network access can be turned off. Web and desktop chats, for agents that caretaker runs itself; everywhere else such an agent is refused instead of running on the host.
