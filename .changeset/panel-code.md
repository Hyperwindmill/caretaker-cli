---
"@hyperwindmill/caretaker-cli": minor
"caretaker-desktop": minor
"webview-ui": minor
---

Web and desktop: **Code**, in the **+** of the panel beside the chat, is an editor for the files of the conversation's folder, with its tree, a search by name and images. A button on each operation of the agent that read or changed a file opens it there, at the right line. You save by hand, never over a version you have not seen; what the agent changes meanwhile is shown at once, or asked about when you have something unsaved. Selected lines can be quoted in the message, and the agent is told which files you have edited.

The `write` tool no longer overwrites a file that changed after the agent read it: it has to read it again first.
