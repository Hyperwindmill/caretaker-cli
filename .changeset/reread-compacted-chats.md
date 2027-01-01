---
"@hyperwindmill/caretaker-cli": minor
"caretaker-vscode": minor
---

After a conversation is compacted, the agent can search and read the original with a new tool, `read_conversation`, when the note lacks a detail. `/compact` now works in the terminal, in VSCode (with **Compact now** too) and in editors that use `caretaker acp`, which draw the compaction where they know how. The terminal's context line says at which point the conversation is compacted, or why it is not.
