# Desktop assistant

The desktop app can open a conversation from anywhere. Press a global shortcut and caretaker comes to the front on a **new session with the agent you chose**, in voice conversation mode with the mic already open when voice is configured, otherwise with the composer focused.

Turn it on in **Settings → Desktop**: pick the assistant agent and the shortcut (default `CommandOrControl+Shift+Space`).

## Linux on Wayland

Under Wayland (recent GNOME, for example) applications cannot register global shortcuts. Bind this command to a key in your desktop environment instead (GNOME: Settings → Keyboard → Custom Shortcuts):

```bash
caretaker-desktop --assistant
```

It reaches the running app and does exactly what the shortcut does.

## Switching project by voice

Turn on `set_workspace` for the assistant agent, and the `mcp__task__*` tools so it can list projects. Then say "switch to the backend project, then…": the agent moves the conversation into that project, and from the next turn it works in the project's folder, with its `AGENTS.md` and its memories. Each new activation starts again from the agent's own folder.

This needs a native agent: ACP and Claude Code agents do not get caretaker's own tools.
