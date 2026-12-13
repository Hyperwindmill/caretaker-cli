---
"@hyperwindmill/caretaker-cli": patch
---

The planning phase is read-only in two cases where it was not: a planner on an ACP agent whose own permission mode never asks (Claude Code with `auto` as default mode) is now switched to a mode that asks, and a sub-agent dispatched by a planner inherits the planner's restrictions instead of using its own tools. `caretaker-cli run --read-only` follows the same rules.
