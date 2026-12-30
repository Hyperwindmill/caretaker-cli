---
"@hyperwindmill/caretaker-cli": patch
"webview-ui": patch
"caretaker-vscode": patch
---

Tool confirmations: a tool set to "Ask" on a sub-agent now asks even when the main agent does not have it on "Ask" (before, it ran without a word), and so does every permission request of an ACP sub-agent. The confirmation card shows the whole arguments of the call instead of their first 400 characters.
