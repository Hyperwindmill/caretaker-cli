---
"@hyperwindmill/caretaker-cli": minor
"@hyperwindmill/caretaker-protocol": minor
---

A chat in a project can coordinate instead of working: choose **Coordinate tasks** when you start it, and the agent hands every change to autonomous tasks, passes them what you write, word for word, and reads you the results, without touching files or running commands. Each task has a card in the chat with its state. These tasks start at once, and at most two of their cycles run together (Settings → General). Tasks of a project that is not a git repository now run one at a time. In the protocol, a task has `origin` and a task message `note` and `ownText`.
