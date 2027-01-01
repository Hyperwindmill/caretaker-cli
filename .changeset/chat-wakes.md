---
"@hyperwindmill/caretaker-cli": minor
---

Chats can go on by themselves. One that coordinates tasks wakes up when a task it started finishes, is blocked or makes no progress: the agent reads the result and tells you, or asks what is missing, also with no page open. Any agent can ask to be woken after some minutes (the `mcp__wake__*` tools, off by default): pending wake-ups are above the message box, can be cancelled, and survive a restart. After 10 turns in a row without a message of yours the agent stops and waits. Tasks started by a chat have no notification of their own: the chat's is enough.
