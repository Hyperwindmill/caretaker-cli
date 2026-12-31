---
"@hyperwindmill/caretaker-cli": patch
"webview-ui": patch
---

The web page no longer opens its connection twice at start: sometimes the first message was lost and the page stayed on "Add an agent in Settings" until reloaded.
