---
"@hyperwindmill/caretaker-cli": patch
---

Docker isolation of tasks: a sub-agent's commands run in the container of the agent that called it, git hooks written in the container are never run on the host by the automatic commit and push, and a command stopped by a timeout or by Pause is ended inside the container too. An ACP agent in a container is always put in a mode that asks before it runs a command.
