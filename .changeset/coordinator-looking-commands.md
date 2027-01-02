---
"@hyperwindmill/caretaker-cli": patch
---

The planner of a task no longer stops halfway with an ACP agent such as Antigravity. Simple shell commands that only read (`ls`, `grep`, `cat`…) are let through, in a chat that coordinates too, because some agents have no other way to look into a folder; and when caretaker refuses a call and the agent ends its turn there, it is told who refused and goes on.
