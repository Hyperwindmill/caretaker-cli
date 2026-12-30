---
'@hyperwindmill/caretaker-cli': minor
'webview-ui': minor
'caretaker-types': minor
---

The supervisor can work in scheduled services too (heartbeat, Telegram, email triage), with a switch of its own, off by default. What it does not approve does not run. Only the instructions of the service count as the owner's permission, never the text of an email; on Telegram, only what an allowed person wrote and did not forward. There the refused calls are listed in the chat, and the owner can allow one by answering. Without it, services run as before.
