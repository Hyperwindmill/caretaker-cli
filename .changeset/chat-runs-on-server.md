---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
---

In the web and desktop app an agent now goes on working whatever you do with its window: open another conversation, reload or close the page, lose the connection. Coming back shows what it did meanwhile and then the rest live, with the queued messages and the confirmations still waiting, which were refused before; Stop works again on it, and writing in it no longer starts a second run. Two windows on the same conversation follow the same run. After a reload or a lost connection the page reopens the conversation it had.
