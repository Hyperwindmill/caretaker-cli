---
"@hyperwindmill/caretaker-cli": patch
---

A chat that coordinates, and the planner of a task, no longer stop halfway with an ACP agent such as Antigravity. Simple shell commands that only read (`ls`, `grep`, `cat`…) are let through, because some agents have no other way to look into a folder; and when caretaker refuses a call and the agent ends its turn there, it is told who refused and goes on.
