# On your phone

Your phone can open the Caretaker that runs on your computer: the same conversations, tasks and agents, live. Nothing is installed from a store and there is no Caretaker server in between. The computer must be on, awake and with Caretaker running.

Caretaker answers only on its own computer and has no password, so something has to connect the phone to it. The simplest is [Tailscale](https://tailscale.com/kb/1312/serve), a private network between your own devices. If you already have an authenticating reverse proxy with HTTPS, use that one: see [Access](./surfaces#access).

## 1. Know the port

- **Desktop app**: it takes a different port at every start, so give it one that stays. In **Settings → Desktop → From your phone** write a number that no other program uses, for example `3900`, and save. Then quit the app from its tray menu (closing the window is not enough) and open it again. If the port turns out to be taken, the app opens on another one and the same page says so.
- **`caretaker web`**: the port is `3000`, or the one you gave with `--port`.

## 2. Give it an address

Install Tailscale on the computer and on the phone, with the same account, and enable **HTTPS certificates** in the [Tailscale console](https://login.tailscale.com/admin/dns). Then, once, on the computer:

```bash
tailscale serve --bg 3900
```

It prints an address like `https://my-computer.my-network.ts.net`, which only the devices of your Tailscale network can open. It stays after a restart. If that address already serves something else, add a port of its own: `tailscale serve --bg --https=8443 3900`, and the address ends in `:8443`.

::: warning
Whoever can open the address can use your agents, and so your files and your shell. Do not use `tailscale funnel`, which opens it to the whole internet, and mind who else is in your Tailscale network.
:::

## 3. Install it

Open the address on the phone. You can use it in the browser as it is, or install it with its own icon:

- **Android**, in Chrome: menu → **Add to Home screen** → **Install**.
- **iPhone and iPad**, in Safari: **Share → Add to Home Screen**.

The sections and the list beside them (chats, saved canvases, settings) become one menu, which the button at the top left opens. Choosing something closes it, and so does a tap outside. The number on the button counts what waits for you. To pin, archive or delete a chat, open it: its buttons are then in the list. In a task, tap **Checklist** to see its items.

Installed, the page cannot be enlarged with two fingers, as in any app; in the browser it can. Tap an image attached to a message to see it on the whole screen, and tap it again to enlarge it.

## Voice

The phone can use its own voices and speech recognition instead of the computer's: turn them on, on the phone, in **Settings → Voice**. See [Voice mode](../voice-desktop/voice#the-voices-of-your-phone-or-browser).

## Notifications

The phone can tell you when an agent finishes, stops with an error or waits for your confirmation, even while Caretaker is closed there. It needs the `https` address, and on an iPhone or iPad the app opened from the Home Screen.

1. On the phone, go to **Settings → General** and turn on **Notify me about conversations and tasks**, then **On this device also when Caretaker is closed**.
2. **Send a test** tells you at once whether they arrive.

Each device is turned on by itself, a computer's browser included. A click opens the conversation or the task. Nothing comes for a conversation you have before you on any device, nor for a confirmation answered within a few seconds.

Your computer sends the notifications itself, through the push service of the browser's maker (Google, Apple, Mozilla or Microsoft). They are encrypted for your device, so that service does not see the title or the text.
