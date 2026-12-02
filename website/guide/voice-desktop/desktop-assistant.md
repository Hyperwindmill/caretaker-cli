# Desktop assistant

The desktop app can open a conversation from anywhere. Press a global shortcut and caretaker comes to the front on a **new session with the agent you chose**, in voice conversation mode with the mic already open when voice is configured, otherwise with the composer focused.

Turn it on in **Settings → Desktop**: pick the assistant agent and the shortcut (default `CommandOrControl+Shift+Space`).

## Linux on Wayland

Under Wayland the shortcut goes through the desktop's global-shortcuts portal: the first time the app registers it, your desktop asks you to confirm the key or pick another one (GNOME shows its own dialog). The key you confirm there is the one that works, and you can change it later in the desktop's keyboard settings.

If your desktop offers no such portal, or you dismissed the dialog, bind this command to a key yourself (GNOME: Settings → Keyboard → Custom Shortcuts):

```bash
caretaker-desktop --assistant
```

It reaches the running app and does exactly what the shortcut does.

## Switching project by voice

Turn on `set_workspace` for the assistant agent, and the `mcp__task__*` tools so it can list projects. Then say "switch to the backend project, then…": the agent moves the conversation into that project, and from the next turn it works in the project's folder, with its `AGENTS.md` and its memories. Each new activation starts again from the agent's own folder.

This needs a native agent: ACP and Claude Code agents do not get caretaker's own tools.
