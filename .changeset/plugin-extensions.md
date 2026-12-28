---
'@hyperwindmill/caretaker-cli': minor
'webview-ui': minor
'caretaker-types': minor
---

Plugins can now extend caretaker's own interface. A plugin declares its extensions in `.caretaker-plugin/extensions.json`; the first extension point, `ui.backdrop`, is a page shown behind the chat messages that can follow the state of the session. Pages run isolated in a sandboxed iframe, caretaker supplies React to those that ask for it, and nothing runs until you turn it on in Settings → Plugins. Web GUI and desktop app only.
