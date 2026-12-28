---
'@hyperwindmill/caretaker-cli': minor
'webview-ui': minor
'caretaker-types': minor
---

Plugins can now extend caretaker's own interface. A plugin declares its extensions in `.caretaker-plugin/extensions.json`: a scene behind the chat (`ui.backdrop`), a page with its entry in the menu (`ui.view`), a choice above the message box (`ui.composer`) and a tool the agent can call (`agent.tool`). Its pages can also follow the state of the session, add instructions for the agent, and read or change the files they declare. Pages run isolated in a sandboxed iframe, caretaker supplies React to those that ask for it, and nothing runs until you confirm what the plugin may do in Settings → Plugins. Web GUI and desktop app only.
