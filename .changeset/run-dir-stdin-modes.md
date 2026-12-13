---
"@hyperwindmill/caretaker-cli": minor
---

`caretaker-cli run` can be driven by another program: `--dir <path>` runs in that directory instead of the agent's own, `-` as the prompt reads it from standard input, `--read-only` lets the agent read and search but not write or run commands, and `--unattended` lets agents on an external runner (Claude Code, ACP) approve their own tool calls.
