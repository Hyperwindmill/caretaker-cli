# Telegram

A **Telegram** service connects an agent to a Telegram bot, so you can talk to it from your phone. Create a bot with BotFather, paste its token into a Telegram service in **Settings → Services**, choose the agent, and fill in **Allowed Chat IDs**.

::: danger Allowed Chat IDs are the only lock
Without them, anyone who finds your bot can use every tool the agent has. Always set them.
:::

Tools set to **Ask** run on their own here, unless you turn on the [supervisor](../introduction/supervisor#in-scheduled-services): then what it does not approve is listed in the chat, and you can allow it by answering.

## How a conversation works

- Each Telegram chat is one ongoing conversation with the agent, kept in its history like any other chat.
- **Several messages in a row get one reply**, written with all of them in view.
- A message that arrives while the agent is still working is held and delivered when it finishes, not refused.
- **Images** (photos, or files with an image type) reach the agent. An image with a caption goes straight through. An image sent on its own waits a few minutes for the text you are probably still typing, unless you have just been talking.
- Anything the bot cannot handle (video, audio, voice notes, other files) is answered with a short note instead of being silently ignored.

The bot token is stored encrypted. The service runs only while the web server or the desktop app is up.

::: info External agents
[ACP](../providers/acp#images-and-files) agents receive the images if they accept them, and the answer says so when they do not. Claude Code agents receive the text of your messages but not the images.
:::
