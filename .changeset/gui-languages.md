---
"webview-ui": minor
"@hyperwindmill/caretaker-cli": minor
"@hyperwindmill/caretaker-protocol": minor
"caretaker-types": minor
"caretaker-vscode": minor
"caretaker-desktop": minor
---

Caretaker speaks Italian as well as English, in the web interface, the desktop app and the VSCode sidebar. The language is picked in Settings → General and applies at once; left on Automatic, it is that of the browser or of VSCode. The tray menu and what the Telegram bot itself says follow the chosen language too. Prompts, what agents write, logs, the terminal interface and the API stay in English.

Errors and the notes caretaker writes in a task keep their English text and now carry an optional `code` and `params`, so that a client can show them in another language. Plugin pages know the language through `useLanguage()`.

The navigation column on the left is a little wider, to fit the longer names.

The agent behind a Telegram bot now reads an English line, no longer an Italian one, when a message has images and no text.
