---
"@hyperwindmill/caretaker-cli": minor
"caretaker-vscode": minor
"webview-ui": minor
"caretaker-types": minor
---

Long conversations are compacted for the model. When one reaches the threshold (40% of the model's context window by default), caretaker leaves out the results of old tool calls or, when that is not enough, puts a note written by the model and your own messages in place of the older part, and the agent goes on. You keep the whole conversation. The threshold is a percentage of the window or a number of tokens, in Settings → General, and each agent can have its own, which editing the agent in the terminal leaves as it is. It is shown next to the context percentage, which also says when a percentage cannot work because the window of the model is not known. In the web and desktop chat you can compact at any time from the context bar or with `/compact`. It works for chats, Telegram, services and autonomous tasks; external agents keep doing it by themselves.
