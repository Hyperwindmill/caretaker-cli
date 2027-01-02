# webview-ui

## 0.69.0

### Minor Changes

- 9ac73ce: Settings → Providers says when an ACP agent (Claude, Codex, Antigravity…) is older than the version in the official registry, with a button that updates it and keeps your own arguments. Until now a provider stayed on the version it was added with and nothing said so: one reason why new models could be missing from its list. Open chats use the new version from their next message.

### Patch Changes

- 56a1036: A chat that coordinates tasks keeps the agent's own tools and permissions. It is told to leave the changes to the project to tasks, but it can write in its own folder (memory, notes), run commands, and do something itself when you ask. To be asked first, set those tools to "Ask" on the agent.

## 0.68.0

### Minor Changes

- 7424463: In a browser or on the phone, voice mode can use the device's own speech recognition and voices instead of the configured engines: two options in Settings → Voice, off by default and kept on each device. When the device's do not start, the configured engine takes over.

### Patch Changes

- 3d57e4b: Voice conversation works out when you stop speaking on an iPhone too, both with the phone's own recognition and with the configured engine. While the device's recognition listens, the words it understands are shown above the message box, and a line says when it heard nothing and the configured engine takes over. There you also see who is listening or speaking: this device or caretaker.

## 0.67.0

### Minor Changes

- 02031ce: On a phone the page stays still: it is not dragged, does not bounce and is not enlarged when a field is touched, and with the keyboard on the title stays in sight. In the installed app the pinch is off too; in the browser it still works. An image attached to a message opens on the whole screen, where a tap enlarges it.

## 0.66.1

No changes in this release.

## 0.66.0

### Minor Changes

- 6b566bd: The Caretaker inside the desktop app can be opened from a phone. **Settings → Desktop → From your phone** gives the app a port that stays the same, in place of a new one at every start, so that `tailscale serve` or a proxy of yours can point to it. The app still answers only on its own computer.
- 3809a45: The web app can be installed on a phone, and notifications can arrive also with it closed (Settings → General → On this device also when Caretaker is closed). It needs HTTPS.
- 82f09b3: The web app can be used from a phone. On a small screen the sections and the lists beside them (chats, saved canvases, settings) are a menu that opens from a button and closes once you choose, instead of taking most of the width. A task's checklist opens at a tap, and the rows of buttons that went out of the screen, Send included, go on a second line. Under the message box the choices (voice, supervisor, reasoning) share one line, with the buttons on the next.

### Patch Changes

- 30cfc1d: On a new chat, the folder button and the agent, mode and branch selectors beside it have the same height.

## 0.65.1

No changes in this release.

## 0.65.0

### Minor Changes

- 55c2642: When an agent uses a plugin's tool, every page of that plugin that is loaded gets the call, not only the page the tool names. A plugin that draws in the chat's panel while it is open, and behind the chat while it is closed, can now show what the agent asks for in both.

## 0.64.0

### Minor Changes

- 4bc10f9: Long conversations are compacted for the model. When one reaches the threshold (40% of the model's context window by default), caretaker leaves out the results of old tool calls or, when that is not enough, puts a note written by the model and your own messages in place of the older part, and the agent goes on. You keep the whole conversation. The threshold is a percentage of the window or a number of tokens, in Settings → General, and each agent can have its own, which editing the agent in the terminal leaves as it is. It is shown next to the context percentage, which also says when a percentage cannot work because the window of the model is not known. In the web and desktop chat you can compact at any time from the context bar or with `/compact`. It works for chats, Telegram, services and autonomous tasks; external agents keep doing it by themselves.
- 6ec76e0: In the web GUI and the desktop app the panel on the right of the chat has a first tab, **Details**: where the conversation works, with its branch and worktree, whether the agent works on the spot or coordinates tasks, its container, how full the context is, the canvases you closed and the agent. The title bar and the row under the message box keep only what you need at a glance. The panel has one width for all its tabs, the one you drag it to, and can be closed.
  
  Extensions can add a section to it, with the new point `ui.panel`. `ui.backdrop` works as before, and a page can tell whether the panel is on screen, so that a plugin can use both. The menus of `ui.composer` are now in the panel instead of above the message box.
- c32762b: Chats in Docker, off by default, in the settings of an agent: its commands run in a container, one for each chat, that sees only the chat's folder and the agent's own. It takes the project's image, or the agent's; network access can be turned off. Web and desktop chats, for agents that caretaker runs itself; everywhere else such an agent is refused instead of running on the host.
- 4c21a72: A new conversation can work in a git worktree of its own, in the web GUI and the desktop app: a branch made from the last commit of its folder, where the project's bootstrap commands run first, in the chat's container when it has one. Your folder stays as it is. **Close the worktree** in the panel beside the chat commits what is left, runs the teardown commands and removes it, keeping the branch; archiving or deleting the conversation does the same. Every conversation in a repository now shows the branch it is on.
- ba8024a: A model that goes round in circles is stopped. When it keeps writing the same text, the same reasoning or the same piece of a command, or makes the same call 20 times in a row with the same result, caretaker ends the turn, closes the connection to the provider and says why. The repeated part is not kept in the conversation. In a task it counts as a cycle without progress. It works with the models reached through an API (Ollama, OpenAI, Anthropic and the others), not with Claude Code and ACP agents.
- 9cfb65b: The work a conversation did in its git worktree can be merged into its folder, or put in a pull request (on GitLab a merge request), from the panel beside the chat: also after the worktree was closed. What is not committed yet is committed first. In the web GUI and the desktop app.
- 8bd7a21: A conversation that has already begun can move into a git worktree of its own, go back to its folder and return to the worktree: from the panel beside the chat, or by the agent with the new tools `mcp__worktree__*`, off until you turn them on. Native agents only, in the web GUI and the desktop app.

### Patch Changes

- 56da0f1: A task cycle stopped at its time limit says so in the thread, and where to raise it, instead of "This operation was aborted". It now counts as a cycle without progress, so after five in a row the task is paused: before, a model too slow for the limit started over for ever. The npm page presents caretaker as it is today.
- 3c3b55d: Turning on Chats in Docker fills in an image, `node:26`, when the agent has none, instead of leaving the first command to fail. The examples in the forms name the same one.

## 0.63.0

### Minor Changes

- c206b06: Conversations can be archived: they move to a closed group at the bottom of the list, where you can open, search and restore them, and writing in one takes it out. In Settings → General you can have conversations without a message for a number of days archived, or deleted, by themselves. Pinned ones are never touched. Off by default.
- c55a4a4: The web and desktop apps have a light theme. Settings → General chooses between light, dark and automatic, which follows your system and is the default. Canvases and plugin pages follow it too, and the logo there is the round one; messages stand out in white on a light grey background. In VSCode, light editor themes are easier to read.
- f9bc034: A finished task can be opened as a GitHub pull request or a GitLab merge request, from its page or from the chat that started it. The title and description are written by the agent, or prepared from the task, and you can change them before you confirm. Official domains are recognised by themselves; for your own server choose the service in the project's settings. It uses the project's token, or `gh` / `glab` when they are signed in. Caretaker then follows the request: its checks, conflicts and new comments are on the card and can be sent back to the task, whose new commits then reach the request by themselves; when it is merged on the site the task counts as merged and its chat goes on. `gh` and `glab` can also be signed in through a variable, such as `GH_TOKEN` or `GITLAB_TOKEN`.

## 0.62.0

### Minor Changes

- 0cfb2c3: "Coordinate tasks" can be turned on and off in an open conversation, from its title bar. With it off the agent works itself again, while the tasks it started go on and still wake the chat.

### Patch Changes

- 136531a: Antigravity reaches the tools of an MCP server through a tool of its own, `call_mcp_tool`. Those calls are now recognised as the tool they stand for: the task, merge and canvas cards, the pre-approval of Caretaker's own tools and `memory_read` work with it, in new conversations and in those saved before.
- 868d927: Italian: the `planning` task status reads "pianificazione" instead of "in piano".
- fa86c51: Links in chat messages and task notes open in the browser: in the desktop app they replaced the app in its own window, and in the web GUI they took over its tab.
- 6cfcb4e: The open list of every menu is readable: "Work here / Coordinate tasks" in the title bar showed white text on white.

## 0.61.0

### Minor Changes

- 8599497: The model of ACP agents: the agent form lists the models the agent offers, the chosen one is now really used in chats, tasks and services (before, the field was only a label), and an empty field keeps the agent's own. Above each answer the chat shows the agent's name and the model that wrote it, for every provider.
- ea13900: Reasoning level in the web and desktop chat for the API providers too: Anthropic, OpenAI, Grok, Gemini, OpenRouter and Ollama, with the levels of the model in use, and for Claude Code. A model that can only switch its reasoning has On and Off. If a provider refuses a level, the answer comes without it.
- 37ed6ff: Reasoning level in the web and desktop chat, for ACP agents that offer it: a menu under the message box lists the levels of the model in use, the choice counts from the next message and is saved with the conversation. A level the model does not have is not sent, and the chat says so. Automatic, the default, leaves the agent as it is.
- ce65dd9: An agent can have a default reasoning level, chosen in its settings among those of its model (press Fetch). It counts in new chats and wherever nobody chooses: autonomous tasks, services, Telegram, `caretaker run`, sub-agents and the supervisor's own agent.
- 3759d8e: The reasoning level can be chosen in editors too: in Zed, and in any other editor that uses caretaker through `caretaker acp`, as an option of the conversation; in the VSCode sidebar with the same menu as the web chat.

### Patch Changes

- dd6108a: Editing a saved ACP provider shows its agent (Google Antigravity, Claude, Codex…) instead of "Custom (manual command)", with the installed version of a binary agent and an Update button when the registry has another one. Picking the same agent again no longer empties the command.
- 7e92278: The web page no longer opens its connection twice at start: sometimes the first message was lost and the page stayed on "Add an agent in Settings" until reloaded.

## 0.60.0

### Minor Changes

- 2b968a7: An agent's folder is now the place for its own files, and no longer only the directory it works in. `@` references in the system prompt are always read from it, and the file tools reach it wherever the agent works; ACP agents and Claude Code get it as an additional directory. In autonomous tasks, a folder that overlaps the repository stays out of reach. A sub-agent with a folder of its own now works in its caller's directory instead of that folder.
  The agent form now calls the field "Agent's Folder" and explains it.
- 2258215: Web and desktop: the chat list shows how each conversation is doing. A spinner while its agent works, a mark when it waits for a confirmation, a dot when it has finished or failed and you have not read it yet. The number of conversations that want you is on the Chat button and in the page title.
- e976369: Web and desktop: system notifications for conversations, off by default (Settings → General). One comes when an agent finishes, stops with an error or waits for a confirmation, unless you are looking at that conversation; a click opens it, also when the desktop window is in the tray. Browsers allow them only over HTTPS or on localhost.
- 85ba16c: In the web and desktop app an agent now goes on working whatever you do with its window: open another conversation, reload or close the page, lose the connection. Coming back shows what it did meanwhile and then the rest live, with the queued messages and the confirmations still waiting, which were refused before; Stop works again on it, and writing in it no longer starts a second run. Two windows on the same conversation follow the same run. After a reload or a lost connection the page reopens the conversation it had.
- b8bfbb2: The search box of the chat sidebar (web and desktop app) also looks inside the messages: the conversations found this way are listed under those found by title or project, with the text around the words, and open at that message. A conversation now opens at its end at once, also after scrolling up in another one.
- 3d5858b: The chat sidebar of the web and desktop app has a search box, over conversation titles and the names of projects and folders. A new options button turns the grouping by project off, which puts the project under each conversation's title, and orders the projects alphabetically instead of by last use. Both choices are remembered.
- e7049a7: In the web and desktop app, conversations are now organised by the folder they work in, no longer by agent. The sidebar lists those of all agents, grouped by project or folder with the last used on top and by date inside; a menu shows one agent's only. A new conversation starts anywhere: choose its folder and its agent above the message box. A plain folder can be registered as a project from the sidebar.
  Every conversation keeps its own folder, on every surface: giving an agent another folder no longer moves its past conversations, and memories are filed under the project the conversation worked in. The `/` menu of an ACP agent remembers its commands per folder.
- d8b787e: Web and desktop: the chat list shows each project's open tasks above its conversations, drafts included, with the same marks: a spinner while one runs, "!" when it is blocked, a dot when it has finished and you have not opened it. A click opens the task's page. Search, the agent filter and the ungrouped view cover them too. With notifications on, a system notification also tells you when a task finishes or is blocked.

### Patch Changes

- b404c9d: Settings: the buttons of the Voice, Memory, Desktop and API tabs have the app's style instead of the browser's white one, and the links in the forms are readable on the dark background.

## 0.59.1

No changes in this release.

## 0.59.0

### Minor Changes

- f347b22: New provider type, **Anthropic API (Claude)**: Claude models with your own API key, and other servers that speak the Anthropic Messages API, with caretaker's own tools, prompt caching and thinking. The endpoint of a provider can now end in `/v1`, as the form's own example did: it used to give a wrong address.
- 5209807: New provider type, **Gemini (Google)**, through Google's OpenAI-compatible endpoint: caretaker gives back the signatures Gemini 3 asks for with its tool calls, and tells its parallel calls apart. It has not been tried with a real key yet.
- 7bda076: New provider types, **OpenAI** and **Grok (xAI)**, through the Responses API: OpenAI's newest models accept tools only there. They come with reasoning summaries, prompt caching and images, and nothing is stored on the provider's side. Other OpenAI-compatible endpoints stay as they are. Grok has not been tried with a real key yet.
- 2de4350: New provider type, **OpenRouter**, with its address filled in. Models get their reasoning back after each tool call, Claude models use prompt caching, and a failure in the middle of an answer is reported instead of passing for an empty one. It has not been tried with a real key yet.
- 4df0553: Supervisor mode in the web and desktop chat: a second model answers the "Ask" confirmations in your place. What is clearly part of the requested work runs, with a mark on the call; anything else asks you as before, with the supervisor's reason on the card. Off by default: turn it on next to the message box, choose who supervises (an ACP agent such as Claude can too) and write your own rules in Settings → Supervisor.
- bfa0690: The supervisor can work in scheduled services too (heartbeat, Telegram, email triage), with a switch of its own, off by default. What it does not approve does not run. Only the instructions of the service count as the owner's permission, never the text of an email; on Telegram, only what an allowed person wrote and did not forward. There the refused calls are listed in the chat, and the owner can allow one by answering. Without it, services run as before.
- 883c8e4: A tool call is shown while the model is still writing it, with its size and its last lines, in the web app, the desktop app and VSCode. A very long command used to leave the chat looking frozen until it was complete. Stop, pressed while the model writes, no longer ends in an error message. The card for a request too long for the supervisor says how long it is.

### Patch Changes

- 1421166: Printing a canvas, or saving it as PDF, gives a proper page: its own margins and text sizes, backgrounds and colours kept, charts drawn at the width of the sheet. In the desktop app backgrounds were lost, light text on dark came out faded and some charts were empty.
- f6c49a5: Tool confirmations: a tool set to "Ask" on a sub-agent now asks even when the main agent does not have it on "Ask" (before, it ran without a word), and so does every permission request of an ACP sub-agent. The confirmation card shows the whole arguments of the call instead of their first 400 characters.
- 8730259: Zed and JetBrains (`caretaker acp`) now show who answers the confirmations of a conversation: **Ask me** or **Supervisor**. With the supervisor, what is clearly part of your request runs, and the rest is asked in the editor with the reason of the doubt.

## 0.58.0

### Minor Changes

- a71f9ed: Canvas: an agent can show a plan, a checklist, a report or a small interactive page in a panel beside the chat (web and desktop app). It writes Markdown or HTML, caretaker gives it its own style, and the page runs isolated, with no access to the network or to caretaker. Canvases have tabs, can be renamed, copied, printed or saved as PDF, and downloaded; pin one to keep it in the new Canvas section, where every agent can read it, for example as the style to follow. The tools are on for new agents and off for the existing ones, and ACP agents can use them too, with the same Off, Allow and Ask.

## 0.57.0

No changes in this release.

## 0.56.0

### Minor Changes

- abdd548: `caretaker acp` can be set up from the editor. With no agent to talk to yet, the editor offers "Set up caretaker", which opens caretaker's settings in the browser to add a provider and create an agent, and the conversation starts when you press Done. The same command is `caretaker acp --setup`.

## 0.55.0

No changes in this release.

## 0.54.0

### Minor Changes

- 515c4c5: Caretaker speaks Italian as well as English, in the web interface, the desktop app and the VSCode sidebar. The language is picked in Settings → General and applies at once; left on Automatic, it is that of the browser or of VSCode. The tray menu and what the Telegram bot itself says follow the chosen language too. Prompts, what agents write, logs, the terminal interface and the API stay in English.
  
  Errors and the notes caretaker writes in a task keep their English text and now carry an optional `code` and `params`, so that a client can show them in another language. Plugin pages know the language through `useLanguage()`.
  
  The navigation column on the left is a little wider, to fit the longer names.
  
  The agent behind a Telegram bot now reads an English line, no longer an Italian one, when a message has images and no text.
- d07d735: Thinking blocks remember how you left the last one: close one and the next ones start closed, open one and they start open.

## 0.53.0

### Minor Changes

- 26850a5: The web and desktop chat sidebar groups conversations by the date of their last message. Groups can be closed, and the choice is remembered. A conversation can be pinned: it stays in a Pinned group at the top, whatever its date.

## 0.52.0

No changes in this release.

## 0.51.0

### Minor Changes

- 281a5b0: Typing `/` in the chat opens a menu with the commands and skills of the agent's active plugins, in the web GUI, the desktop app, the VSCode sidebar and the TUI. Skills can now be launched by hand: `/skill-name request` loads the skill at once instead of leaving the choice to the model. Slash commands, which only the TUI expanded, now work on every chat surface. The conversation keeps what you typed.
  
  For an ACP agent the menu lists the commands the agent itself advertises, with their argument hints; a new chat offers the last list that agent sent. Its commands now also work in the first message of a chat, or when caretaker has memories to add: they are sent on their own, because the agent only recognizes a command at the start of the prompt.

## 0.50.0

### Minor Changes

- 9fc09c3: The project dropdown of the Projects screen has an "All" entry that lists the tasks of every project together. Creating a task from there asks for its project.
- d13d866: Plugins can now extend caretaker's own interface. A plugin declares its extensions in `.caretaker-plugin/extensions.json`: a scene behind the chat (`ui.backdrop`), a page with its entry in the menu (`ui.view`), a choice above the message box (`ui.composer`) and a tool the agent can call (`agent.tool`). Its pages can also follow the state of the session, add instructions for the agent, and read or change the files they declare. Pages run isolated in a sandboxed iframe, caretaker supplies React to those that ask for it, and nothing runs until you confirm what the plugin may do in Settings → Plugins. Web GUI and desktop app only.

### Patch Changes

- ca44b22: The command is now `caretaker`. `caretaker-cli` stays as an alias, so existing scripts, MCP configurations and the caretaker-tasks board keep working. `caretaker config claude` registers `caretaker mcp` for new setups. If another program already installed a `caretaker` command, npm refuses the install with `EEXIST`: remove that program first.

## 0.49.2

No changes in this release.

## 0.49.1

No changes in this release.

## 0.48.0

No changes in this release.

## 0.47.0

No changes in this release.

## 0.46.0

No changes in this release.

## 0.45.0

No changes in this release.

## 0.44.0

No changes in this release.

## 0.43.0

No changes in this release.

## 0.42.0

### Patch Changes

- 2eb1185: Settings → Desktop: the shortcut hint no longer claims the global shortcut cannot work under Wayland. The desktop asks to confirm the key through its shortcuts portal; `caretaker-desktop --assistant` stays as the fallback.

## 0.41.0

### Minor Changes

- 7e87323: Projects: share team settings through `.caretaker/project.json` in the repository. Registering a project imports bootstrap/teardown commands, Docker image, run budget and phase gates from the file; an opt-in "Keep in sync" checkbox writes them back on save, and the edit form offers Reimport when the file has changed. A new Import button fills Repository URL from the directory's `origin` (SSH converted to HTTPS, credentials stripped).

## 0.40.0

### Minor Changes

- ee66dc9: Projects can define `teardownCommands`, run once before a task worktree is removed (task done, discard, deletion) to release what `bootstrapCommands` set up. Failures are noted on the task and never block the removal.

## 0.39.1

No changes in this release.

## 0.39.0

### Minor Changes

- ff077ed: Chat and task threads show when each message was sent: the time appears next to the bubble's role on hover, and a day separator ("Today", "Yesterday", or the date) marks where a new day begins.

## 0.38.3

### Patch Changes

- bdacd62: Editing a git plugin source in the web GUI no longer breaks its token with `401 Unauthorized` (#2): the token field starts empty and an empty field keeps the stored token, like the TUI. Tokens already damaged by earlier edits work again on the next sync.
- 03f8959: Secret fields in the settings forms now behave the same way: the field starts empty when editing, leaving it blank keeps the saved value, and an optional secret has a "Remove saved value" button. This covers the provider API key, the plugin source token, the project repository token, the orchestration token and the Telegram, IMAP and SMTP secrets of a service; the plugin source, repository and orchestration tokens could not be removed before. The voice keys are unchanged. The TUI plugin source form removes the token when `-` is entered.

## 0.38.2

No changes in this release.

## 0.38.1

No changes in this release.

## 0.38.0

### Minor Changes

- 1c4c00d: Show a notice when a newer Caretaker release is published, with a download link and a one-click update for the terminal CLI. The web GUI and desktop app show a dismissible banner; the TUI prints one line under the logo. Set `"updateCheck": false` in `caretaker.json` to turn the check off.

### Patch Changes

- cb552ac: The update banner's **Update CLI** and **Copy command**, and the TUI's update line, use `pnpm add -g` when the CLI was installed with pnpm, instead of always `npm i -g`.
- be1b415: The running Caretaker version is shown at the bottom of the left navigation bar, and the update banner now also appears on the Projects and Settings screens.

## 0.37.0

No changes in this release.

## 0.36.0

No changes in this release.

## 0.35.0

No changes in this release.

## 0.34.0

### Minor Changes

- c22e51c: API access for other programs: the web server can serve its REST routes on a second port that requires an `Authorization: Bearer <token>` header on every request. Set the port and create or revoke tokens in Settings → API (or pass `--api-port` / `--api-host` to `caretaker-cli web`). The main port is unchanged.

### Patch Changes

- 6518041: The project and task REST routes are now described by an OpenAPI 3.1 document at `/api/openapi.json`, with an interactive explorer at `/api/docs`. Settings → API links to it.

## 0.33.0

### Minor Changes

- ad71e39: Services: a Run now button starts a heartbeat or email triage run immediately (even when the service is Off), and the Execution Console follows any service run live, cron-started ones included, until its log is saved.

### Patch Changes

- ca56fa5: Email triage: "Max emails per run" now goes up to 200 (the scan window) instead of 50. Only envelopes reach the triage prompt, so the per-call body cap of `email_fetch` no longer applies to it.

## 0.32.0

No changes in this release.

## 0.31.0

### Minor Changes

- 619924c: Built-in local transcription (Whisper on ONNX, `sttEngine: 'builtin'`): voice mode can run with no Docker and no transcription endpoint. Model and runtime are downloaded on demand from Settings → Voice.
- 23ad367: `set_workspace` accepts `agent_default: true` to return the chat session to the agent's own working directory.

## 0.30.0

### Minor Changes

- 4302232: Desktop assistant: a global shortcut (or `caretaker-desktop --assistant`) opens the desktop app on a fresh conversation with a configured agent, in voice conversation mode when voice is available. New `set_workspace` builtin moves the current chat session into one of the configured projects for the rest of the session.
- fb1a6af: Built-in local voice (Pocket TTS on ONNX, runtime and model downloaded from Settings → Voice), streaming playback for every synthesis engine, and a per-language pronunciation dictionary.
  
  Listing voice models from the settings form no longer sends the stored API key to an endpoint typed but not yet saved: the stored key only goes to the host it was saved for.
  
  Streamed speech waits for an adjustable playback buffer (Settings → Voice, default 500 ms) before starting and after a stall, instead of stuttering.

## 0.29.0

No changes in this release.

## 0.28.0

No changes in this release.

## 0.27.0

## 0.26.1

## 0.26.0

### Minor Changes

- acac694: Autonomous task cycles are recorded as sessions and viewed live with the chat renderer; agents receive handoff notes instead of full transcripts.
  - Every developer, planner and review cycle is a chat session under its agent, hidden from the chat lists and deleted with its task. The task thread shows one card per cycle; clicking a card opens it full pane, live while it runs.
  - Agents get handoffs, not transcripts: history replay and `task_get_state` carry only chat notes, reviews and plans. A cycle that ends without a note gets a host-written fallback.
  - The memory sweep reads task cycles through their closing recap only.
  - Legacy task threads are shown as they were stored.

- 134d201: Web GUI and desktop app: a persistent left navigation rail (Chat / Projects / Settings) replaces the three per-screen navigation schemes (sidebar footer buttons, Projects header buttons, Settings "back to chat"). The empty Projects screen links straight to Settings → Projects. The VSCode sidebar layout is unchanged.

### Patch Changes

- a4321bd: The Projects screen reopens on the last selected project, also in the desktop app: the choice is stored server-side in `ui-state.json` instead of the browser's localStorage, which the desktop app loses on every launch (new port, new origin).

## 0.25.1

### Patch Changes

- 14a6151: ACP presets follow-ups found with a real Antigravity install:
  - Binary presets keep the registry's `args`/`env` in both provider forms (Antigravity on Linux needs `--uid=`, without it the server aborts at boot); only the command waits for Install or a pasted path.
  - A child that fails the ACP handshake now surfaces its stderr tail in the runner error instead of a bare "connection closed".
  - `auth_required` at session start: interactive chats run the agent's first advertised login method (browser OAuth for Antigravity) and retry; scheduled/autonomous runs fail with a readable hint to log in via one interactive chat first.

## 0.25.0

### Minor Changes

- b7d5a26: ACP agent census: the provider form (relabeled "External agent (ACP)") offers presets from the official ACP Agent Registry instead of hand-typed commands — npx/uvx agents prefill directly, binary-distributed agents (Google Antigravity, Cursor, goose, …) are downloaded, checksum-verified and installed under ~/.caretaker/acp/ by caretaker. New agent-level `acpMode` pins an ACP agent to one of its own permission modes (session/set_mode) so interactive chats can run auto-approved at the source.
  - Provider-type label everywhere: "External agent (ACP)".
  - Registry service: fetch/normalize/cache of the official ACP Agent Registry.
  - Binary installer: download + sha256 + extract into ~/.caretaker/acp/<id>/<version>/.
  - Bridge messages + web/VSCode hosts for registry fetch and managed install.
  - Provider form presets (webview): agent census select, install flow, "External agent (ACP)" label.
  - TUI provider presets (npx/uvx prefill; binary presets point at the web installer or manual path).
  - Agent-level acpMode: session/set_mode at session start for interactive runs.
  - Docs: census workflow in README, architecture notes in CLAUDE.md.
  - Review fixes: network timeouts on registry fetch and binary download; an agentless registry response never overwrites the last-good cache; TUI presets prefill instead of auto-saving.
  - Installer hashes the download while streaming it to disk; webview binary presets keep the command field visible (filled by Install or pasted by hand).
- 8c5e18f: New provider type `acp`: drive any Agent Client Protocol agent (claude-agent-acp, codex-acp, Google agy_acp_server, …) as a caretaker runner — side-by-side with the claude-code runner. One ACP client implementation covers chat on every surface, scheduled runs, and autonomous task cycles (planner read-only via permission policy, Docker confinement via deny-execute + a bridge-injected run_command tool).

### Patch Changes

- 29ed86f: ACP agent UI parity: the agent settings forms hide the native tool/plugin pickers, maxTurns, and model listing for ACP providers (model becomes an optional label), and interactive chats now surface a confirmation card for every permission request an ACP agent raises (previously auto-approved because `confirmTools` is empty for external runners), with "always" remembered per tool name in-session.

## 0.24.0

## 0.23.0

### Minor Changes

- e7b3202: Project ids are now user-chosen slugs and task ids are `<projectSlug>-<seq>` composites; ids are never reused after deletion. Existing numeric ids migrate automatically and byte-compatibly on first use (worktrees, containers, and managed clones keep their names). `ProjectConfig.id` and `Task.id`/`Task.projectId` are now strings; `Task.seq` and `ProjectConfig.nextTaskSeq` are new fields.

### Patch Changes

- 70ad462: Review fixes on the slug-ids work: project deletion from the settings form no longer races the new referential guard (the DELETE route is now awaited as the single delete path, instead of an optimistic saveConfig that the guard would reject with a spurious error), and `GET /api/tasks/:id/messages` gains the same charset guard as its sibling routes.

## 0.22.0

## 0.21.0

## 0.20.0

### Minor Changes

- 8662e9d: Projects can be backed by a remote HTTPS git repository: caretaker clones the repo itself (into the project directory, or a managed folder under `~/.caretaker/repos/` by default), pulls right before each task's worktree is created, and pushes task branches to the remote — after every work cycle (best-effort) and, as a hard gate, before worktrees are removed at task completion or manual discard. Access tokens are stored encrypted and passed to git via an inline credential helper (never on the command line or in `.git/config`); repository URLs carrying embedded credentials are rejected, since those would end up in both. The Projects settings UI gains Repository URL/token fields plus a Clone/Sync button with streamed progress and a derived repo-status badge (`POST /api/projects/:id/sync`, `GET /api/projects/:id/repo-status`).

  Sync is hardened against inherited state: every pull realigns `origin` to the configured URL before touching the network (so the token is never offered to a host the project didn't name), deleting a project removes its managed clone (project ids are reused, and the next project would otherwise inherit the old checkout), and a managed clone that has diverged from its upstream is reset instead of failing `pull --ff-only` forever. Network git operations now time out after 120 s, and discarding a worktree is refused while the task is running — matching the guard task deletion already had.

## 0.19.0

### Minor Changes

- 032f0ea: Add `Dockerfile.web` and `docker-compose.web.yml` to run the caretaker web GUI
  (`caretaker-cli web`) in a container on Node 24. Multi-stage build (pnpm
  filtered install + `pnpm deploy --prod` onto a `node:24-bookworm-slim` runtime
  with the git and Docker CLIs). Documents Docker-out-of-Docker (host socket
  mount) and the two identical-path volumes (caretaker home + workspaces folder)
  that autonomous-task Docker isolation requires from inside a container.

### Patch Changes

- abf3e47: Autofocus the chat composer when it becomes usable again (turn finished, tool
  confirmation resolved, or an agent selected) and on initial load. Focus is only
  restored when the webview already holds focus, so the VSCode sidebar never steals the
  caret out of the code editor. Adds a pure shouldFocusComposer predicate
  (composer_utils.ts) plus ref/useEffect wiring in Composer.tsx; no ComposerProps
  contract change.
- 1653aa1: Make the autonomous task execution log more compact: tool calls now render as
  left-aligned bubbles with a shortened preview instead of full-width blocks, and
  consecutive tool calls flow inline on a wrapping row instead of each occupying its
  own line. Hover or focus a bubble to preview its full arguments; click to pin an
  expandable, scrollable popover. The main chat and scheduler views are unchanged.

## 0.18.0

### Minor Changes

- ebfd24e: Add an optional separate synthesis endpoint (`ttsEndpoint` + `ttsApiKey`) to voice mode, so synthesis can be routed to a different host than transcription — e.g. a local openai-edge-tts container for Microsoft Neural voices while Speaches handles transcription. The transcription key is never sent to the synthesis host. The managed local backend is now parameterized over a target (`stt` / `tts`) with a two-entry spec table: `GET /api/voice/backend` returns `{ stt, tts }` and the start/stop/delete routes take `?target=stt|tts`. The voice catalogue fetcher now accepts `{"models": [...]}` (not just `{"data": [...]}`) and falls back to `/voices/all` when no TTS model carries its own voices, with voice ids read from the `"name"` key. The Voice settings tab now shows synthesis endpoint/key fields, an "Use Microsoft Edge voices" prefill button, and renders one managed-backend block per container.

### Patch Changes

- e31a33d: Fix the chat UI freezing on long conversations (around 200k tokens) in the web GUI, the
  desktop app and the VSCode sidebar. Markdown is now parsed once per message and cached,
  the message list and its items are memoized so typing in the composer no longer re-renders
  the whole thread, and collapsed tool blocks no longer mount their (often very large)
  results until expanded.

## 0.17.0

### Minor Changes

- 1db6f1d: Make a task's title and objective editable after creation. The task edit view now shows a title input and an objective textarea with Save/Cancel instead of read-only text, backed by a new `PATCH /api/tasks/:id` route and a new `mcp__task__task_update_details` tool (both accept either field on its own; a blank title is rejected, an empty objective is allowed). Edits are not blocked while a task is running — the objective is re-read at the start of each cycle.
- 17c28ce: Conversation-mode voice now speaks every finalized assistant bubble in order
  as it closes (previously only the last bubble of a turn was read), and the
  agent is told via a per-turn system-prompt block that its reply will be read
  aloud, so it writes well-punctuated, speakable prose. The mic reopens only
  after the last bubble finishes playing and the harness turn is over. Applies
  to both native and claude-code providers. The voice flag is wired end-to-end:
  the renderer sets it on the start message for conversation-mode transcripts,
  the web server forwards it to harness.run, and the VSCode host ignores it
  (voice is unavailable in the sidebar, and the field is optional). Documentation
  updated in CLAUDE.md and README.md.

## 0.16.0

### Minor Changes

- 857cf2f: Add a Delete button for the managed Speaches voice backend: `POST /api/voice/backend/delete` removes the container (`docker rm -f`) while keeping the model-cache volume and image, so a container with stale creation-time state (e.g. frozen DNS after switching networks) can be recreated with Start. Idempotent when the container is already gone; refused with 409 while a start is in flight. The Voice settings tab gains a two-step-confirm Delete button.

## 0.15.1

### Patch Changes

- e566551: Fix the voice mode select (Dictate / Conversation) rendering its open dropdown
  white-on-white: the select is deliberately transparent, so Chromium painted the
  popup panel light while the options inherited the composer's light text. The
  options now carry the dropdown colors explicitly.
- f12843b: Hide the Voice settings tab in the VSCode sidebar. Voice mode is out of scope
  there (the webview CSP blocks microphone access), and settings for a capability
  a surface cannot offer should not be shown on it — the same pattern that already
  hides the Projects and Scheduler tabs. Voice is configured from the web GUI or
  the desktop app, which share the same on-disk config.

## 0.15.0

### Minor Changes

- 147bb16: Voice mode: let caretaker manage the local Speaches container

  An empty Settings → Voice tab offers **Use local defaults**, prefilling the form
  with the canonical local setup (Speaches on port 8969, whisper-small, Kokoro) for
  the user to review and save — including changing the port in the endpoint if 8969
  is taken on their machine.

  Settings → Voice grows a **Local backend** block that detects, starts and stops the
  Docker container behind your speech endpoint, so voice works on a machine with
  Docker without touching a terminal. Start pulls the image (about 2 GB the first
  time, with progress), launches the container, waits for it to answer, and installs
  the transcription and synthesis models you configured — Speaches does not fetch
  models on demand, so skipping that would leave the backend healthy and 404-ing on
  the first request. Stop stops the container and nothing else: the model cache is a
  named volume that survives, so the next start is quick.

  The endpoint you configure is the source of truth and the container is bound to
  match it — caretaker parses the port out of `voice.endpoint`, never rewrites it and
  never probes for a free one. So the block appears only for a loopback endpoint, and
  a busy port surfaces Docker's own error rather than being silently worked around.
  The three Docker failure modes are reported apart, because the fixes differ: not
  installed, daemon not running, and your user not being in the `docker` group.

  New optional `voice.autoStartBackend` starts the container when the web server
  boots (off by default, and available in the Electron desktop app too, since it
  forks that server). It is fire-and-forget and never fatal — the server comes up
  whether or not the backend does.

- da1ad0a: Add voice mode (dictation and hands-free conversation) using OpenAI-compatible speech services.
  The Voice settings tab can read the endpoint's installed models to turn the model and voice
  fields into pick-lists, including each synthesis model's own voices labelled by language, and a
  speaking-rate multiplier for voices that read too slowly.
  `docker-compose.voice.yml` starts a local Speaches backend so nothing leaves your machine.

## 0.14.2

## 0.14.1

## 0.14.0

### Minor Changes

- 40b303b: New `caretaker-cli config claude` subcommand: one-shot setup that registers caretaker's stdio MCP server (`caretaker-cli mcp`) in your Claude Code user-scope config, so an external Claude Code session can drive caretaker's task/project tools. It checks the `claude` CLI is installed, warns if `caretaker-cli` isn't on PATH, is idempotent (no-op if already configured), and delegates config-writing to `claude mcp add` to stay forward-compatible with Claude Code's config format.
- 776432c: New `caretaker-cli mcp` subcommand: a general-purpose MCP server over stdio that exposes caretaker's `mcp__task__*` task/project tools to external MCP clients (e.g. Claude Code), so they can inspect and steer autonomous tasks/projects symmetrically with in-harness agents — no running web server and no token. The server reuses the exact task-tool definitions and server-wrapping the per-task HTTP bridge uses (extracted into a shared `mcp/task_server.ts`), and its trust boundary is local process access to `CARETAKER_HOME`. The existing token-guarded, per-task `/api/mcp/task` bridge is unchanged.
- 401951d: claude-code agents: `--strict-mcp-config` is now **opt-in per agent** via a new `strictMcp` boolean (default off). Previously the per-run MCP config was always strict, which silently ignored the user's own `~/.claude` MCP servers. Now the default **merges** them with caretaker's, so anything set up for Claude Code (e.g. a `caretaker-cli mcp` stdio server for the `task_*` tools) is available in an in-caretaker chat too. The flag applies uniformly, autonomous task runs included. Turn **Strict MCP config** on in the agent form to restore the isolated (caretaker-only) toolset.

  Behavior change: existing claude-code agents with configured `mcpServers` go from strict to merge on upgrade — set `strictMcp: true` to keep the old behavior.

## 0.13.1

### Patch Changes

- f338b8e: Clarify that `bootstrapCommands` is a list of independent shell invocations, not
  a single script. Each entry runs as its own shell (`docker exec … sh -lc` under
  Docker, otherwise `/bin/sh -c`) with the working dir fixed, so a `cd` in one
  entry does not carry to the next — dependent steps must be chained inside a
  single entry with `&&`. Documented the footgun in the project settings form
  legend, `README.md`, and `CLAUDE.md`. No behavior change.

## 0.13.0

### Minor Changes

- 29c61bf: Introduce Docker environment isolation for autonomous tasks. Projects can configure a `dockerImage` (via API, config file, or settings UI) so **all** of a task's heartbeat cycles — development, planning, and the DONE-review — run inside a dedicated, isolated Docker container that bind-mounts the task's git worktree (and git metadata) at identical paths and executes as the host user. Native shell commands run in the container via `docker exec`; `claude-code` agents route their shell commands into the container via a PreToolUse settings hook, with file access confined to the working dir. `dockerImage` accepts a pullable image ref or, when it starts with `.`/`/`/`\`, a path to a Dockerfile that is built into a per-project image (`caretaker-project-<id>:latest`). In-container git is best-effort — if the image ships none, add it via a bootstrap command; commits are made host-side regardless. Requires Docker on the scheduler host.

## 0.12.2

### Patch Changes

- 9517ff3: feat(tasks): show the reviewer agent identity on review output in the task log

  Review output was rendered as a plain user bubble, so it wasn't clear which
  agent ran the review. The `review` message now stores the reviewer's
  `name · model` (captured at run time, like the per-cycle developer/planner
  label) and renders as a labeled "🔎 Code review" bubble, confirming the review
  was done by the expected agent.

- aac46b1: fix(tasks): persist the running agent identity on each cycle message so the log distinguishes planner from developer

  The previous label resolved the agent live in the UI by message type, which
  couldn't tell a planning cycle's heartbeat output from a developer cycle's — so
  planning bubbles showed the developer name. The per-cycle message now stores
  `agentLabel` (`name · model`) captured at run time from the role-resolved agent,
  and the thread renders that. It's text of the moment, so it stays correct even
  if the agent is later renamed or re-modelled. The live UI heuristic remains only
  as a fallback for older messages.

## 0.12.1

## 0.12.0

### Minor Changes

- 6011525: feat(tasks): configurable per-cycle run budget (maxRunSeconds) at project and task level

  The per-invocation wall-clock budget is now configurable instead of a hardcoded
  value, and it's a real enforced abort for every provider — not just prompt text
  for native runs. `maxRunSeconds` resolves task → project → provider default
  (120s native, 900s claude-code) via `resolveMaxRunSeconds`, and the run (plus
  the review pass) aborts when it exceeds the budget, reusing the same
  AbortController that Pause fires. Set it on the project settings form or per task
  in the task settings; leave empty to inherit. Native runs stay additionally
  turn-bounded by `agent.maxTurns`.

- 5372744: feat(tasks): project-level bootstrap commands run once on worktree setup

  Projects gain an optional `bootstrapCommands` list. When a task worktree is
  first created (git projects only), the commands run once in order — before the
  agent's first cycle — so the agent doesn't spend tokens on setup like
  `pnpm install`. The run stops at the first command that fails and blocks the
  task with the failed command and its output as the reason. Configured via a new
  "Bootstrap Commands" field in the project settings form.

### Patch Changes

- 69d442d: fix(tasks): restore the Pause/Activate button in the task log view and make it available during planning and reviewing

  The refactor dropped the pause control from the task log header, so an autonomous
  task viewed in its log could no longer be paused. The button is back in the log
  header and, together with the task detail view, now treats `planning` and
  `reviewing` as pausable (not just `active`) — pausing an off-track agent aborts
  the current cycle (the heartbeat skips post-processing on a paused task) and
  prevents the next one, whatever phase the task is in.

- 8a27f64: feat(tasks): show the agent name and model on assistant bubbles in the task log

  Assistant messages in the task execution thread said only "assistant". They now
  carry the responsible agent's `name · model` — the developer agent for cycle
  output, the planner agent for the submitted plan — resolved with the same
  task → project → default fallback chain the runtime uses. Regular chat is
  unchanged (still "assistant").

## 0.11.2

## 0.11.1

## 0.11.0

### Patch Changes

- 8e0ce22: Security: remediate GitHub Dependabot alerts.
  - Add `pnpm.overrides` pinning patched versions of transitive deps (undici, form-data, tmp, lodash-es, markdown-it, linkify-it, qs, js-yaml, esbuild) and bump direct `hono` to `^4.12.25`; bump direct `esbuild` to `^0.28.1` in webview-ui and vscode-extension — clears the transitive/direct alerts, no code changes.
  - Replace `xlsx` (SheetJS) with `exceljs` for `.xlsx` reading in `read_document`/`read_attachment`. SheetJS had two unpatched HIGH advisories (ReDoS, prototype pollution) with no npm fix available. **Behavior change:** legacy binary `.xls` is no longer supported (exceljs reads `.xlsx`/`.csv` only); `.xls` now returns an "unsupported format" message suggesting conversion.
  - Wrap a `Buffer` in `Uint8Array` at the desktop tray-icon fallback write to satisfy the refreshed `@types/node` typing.

## 0.10.1

### Patch Changes

- 3cef808: fix(claude-code): drop empty thinking blocks. Opus (extended thinking off) emits an empty `thinking` block in the final assistant message; it was persisted and rendered as an empty "Thinking Process" box when a chat was reloaded (never live). Guard at parse time (`claude_code_stream`) plus render-side guards in the web and TUI reload paths so already-persisted empty blocks are hidden too.

## 0.10.0

### Minor Changes

- 8f3112d: Claude Code as an optional runner: new provider type `claude-code` runs agents
  through `claude -p` (stream-json) on every surface — chat, headless, scheduler,
  and autonomous tasks (task tools exposed via a token-guarded HTTP MCP bridge).
  Agents on such providers use Claude Code's own tools and permission modes
  (new per-agent permission-mode setting; unattended runs force bypassPermissions).

## 0.9.0

### Minor Changes

- d96430e: Planner SDD mode (opt-in): a new `sddEnabled` tri-state gate (task inherits from project, default off) lets the planner create and edit markdown files during the planning phase — write/edit/multiedit are wrapped with a `.md`-only path guard instead of stripped, while bash stays unavailable. Spec conventions (where/how) are left to the project's own AGENTS.md / agent prompt; the documents land on the task branch via the per-cycle WIP commit. Surfaced everywhere the other gates are: `task_create` (`sdd_enabled`), `task_get_state`, `PATCH /api/tasks/:id/flags`, task/project creation APIs, and the task/project settings UI.

### Patch Changes

- a032ea2: Task worktree auto-commits now use `chore(auto): <title>` instead of `wip: <title>` — `wip` is not a conventional-commits type, so commitlint-style hooks and wip-detecting tools warned on the machine-made commits.
- 537a413: Fix misleading planner/reviewer fallback labels: at task level an unset role falls back to the project-level role first (then the developer chain), so the empty option now reads "Project default" instead of "Same as developer"; tooltips spell out the actual chain. Project-level selects read "Same as assigned agent" (accurate there — a project role has no higher default). Also fixes the project "Planning Phase" select claiming the default is Off — the unset default is On.

## 0.8.0

### Minor Changes

- 308a369: Task agent roles and planning phase: assign a distinct PLANNER, DEVELOPER, and REVIEWER agent per project or per task (planner/reviewer degrade onto the developer chain). New default-on PLANNING phase: activated tasks start in `planning`, where the planner agent runs read-only (write/edit/multiedit/bash stripped), iterates across heartbeat cycles, and starts execution explicitly via the new `task_submit_plan` tool — the plan is persisted to the task thread and replayed to the executing agent. The DONE review gate is now toggleable per project/task (`reviewEnabled`, default on) and runs under the reviewer-role agent. New/extended APIs: `PATCH /api/tasks/:id/agent` (role param), `PATCH /api/tasks/:id/flags`, role/flag fields on task and project creation; task tools gain `task_submit_plan`, a `role` param on `task_set_agent`, and role/flag params on `task_create`.

### Patch Changes

- defe86c: Fix tasks page UX: restore one-click archive, fix "not found" after archiving, and bring the checklist back into the task log view.
  - Fix archive navigation: after archiving/unarchiving from the edit view, navigate back to the list (previously left the user on a "Task not found" screen when "Show archived" was off).
  - Add an inline Archive button on each task row in the list view (with a confirm dialog), restoring the one-click archive flow.
  - Restore the checklist sidebar on the left side of the task log view, with live progress count and toggleable items.

- 28bce1c: Hide Projects settings tab from the VSCode extension

  Completes the gating introduced in 59d3703: the VSCode sidebar no longer shows the "Projects" tab in Settings either. Projects (autonomous tasks) is scheduler-driven, and the VSCode surface never boots the scheduler, so the tab was misleading there. The "Projects" settings tab and the Projects screen are now both gated to the `sidebar` layout (web/desktop) only — matching the Scheduler settings tab. Web and desktop surfaces keep full Projects functionality unchanged.

## 0.7.0

### Minor Changes

- f9a2f4e: Add per-task agent assignment, allowing a specific agent to be assigned to
  a task to override the project's default agent.
  - **Task schema**: the `Task` record gains an optional `agentId` field
    (`string | null`). When `null` or unset, the project's default agent is
    used (existing behaviour).
  - **MCP tools**: `task_create` accepts a new optional `agent_id` parameter.
    A new `task_set_agent` tool allows reassigning a task's agent at any time
    (refused while the task is running).
  - **REST API**: `POST /api/projects/:id/tasks` accepts `agentId` in the
    request body. A new `PATCH /api/tasks/:id/agent` endpoint reassigns the
    agent (409 if the task is currently running).
  - **Scheduler heartbeat**: `runTaskHeartbeatTick` resolves the agent as
    `task.agentId` → `project.agentId` → first agent in `agents.json`.
  - **Web UI**: the New Task form has an agent selector dropdown ("Project
    default" + all configured agents). The task list table has a new "Agent"
    column. The task edit view has an agent selector that is disabled while
    the task is active/reviewing (pause first to reassign).
  - **`task_get_state`** now includes `agentId` in its response.

- 5e6498d: Restructure the autonomous task page into a multi-view section with a paginated
  tasks table, a dedicated task log route, and a dedicated task edit route.
  - The task page is no longer an all-in-one 3-column layout. It now uses a
    lightweight view-router with three routes: **list**, **log**, and **edit**.
    The tasks table gets the full width of the pane.
  - **Project filter**: the projects sidebar is replaced by a project filter
    dropdown at the top of the list view. The selected project is persisted to
    localStorage and remembered across sessions, defaulting to the first project
    on first load. The "Show archived" toggle is also persisted.
  - Project management (add / delete) is removed from this view — projects are
    created and managed from the Settings panel instead.
  - **List view**: a proper paginated tasks table (20 rows/page) with columns
    for ID, title, status badge, checklist progress bar, branch, last-updated
    timestamp, and an edit action. Row click opens the log view; the edit
    button opens the edit view.
  - **Log view**: the execution thread (messages + composer) is now its own
    route with a back button and a status-aware header, keeping the live 3s
    polling.
  - **Edit view**: the objective, checklist, and status actions (pause /
    activate / archive / delete / discard worktree) live in their own route
    with a back button and a "View Log" shortcut.
  - Back buttons reuse the existing `.settings-panel__back-btn` style. New
    CSS classes (`.task-table`, `.task-table__pagination`, `.task-view__header`,
    `.task-view__project-filter`) were added to `styles.css`.

## 0.6.2

## 0.6.1

## 0.6.0

### Minor Changes

- 61a0d81: Add task archive and delete: archived tasks are hidden by default with a "Show archived" toggle and are excluded from the scheduler heartbeat; delete permanently removes a task and its messages from the store. Both are available as MCP tools (task_archive, task_unarchive, task_delete), REST endpoints, and confirm-gated UI actions. A locked/running task cannot be deleted (409) to avoid zombie resurrection by the heartbeat.
- 04c6f3e: Autonomous git tasks now enter a `reviewing` state between `active` and `done`.
  `task_complete` sends a git-isolated task to `reviewing`; the DONE review runs
  as its own heartbeat cycle (no longer inline), transitioning to `active` on
  changes-requested or `done` on pass/max-rounds. The UI shows reviewing tasks as
  active (purple, with a Pause control and an "In review" label) instead of
  misleadingly inactive. Non-git tasks finalize directly to `done` as before.

### Patch Changes

- 95dd100: Fix conversation delete in VSCode sidebar mode by replacing the disabled
  `window.confirm()` call with an inline React confirmation dialog. The
  overlay supports Escape-key and backdrop-click dismissal and renders
  correctly inside both the sidebar and chat layouts (fixes a JSX syntax
  error that broke the build).
- ada15d2: Task chat now reuses the normal chat renderer (MessageList): markdown, thinking, and tool blocks render consistently with the interactive chat instead of raw plain text.

## 0.5.0

### Minor Changes

- 97d36f8: Autonomous tasks now run in a dedicated git worktree on a per-task branch (caretaker/task-<id>-<slug>). Progress is committed every heartbeat cycle; on completion the worktree is removed and the branch is left for review. Non-git projects run in place as before. Adds a "Discard worktree" action (web button + mcp**task**task_discard_worktree tool).
- 699a67d: Add conversation delete to the web app and VSCode sidebar

  The TUI already supported deleting chat sessions; the web GUI and the
  VSCode sidebar did not. Wire a `deleteSession` message through the
  host↔view bridge and handle it in both hosts (the local web server and
  the VSCode sidebar), then expose a delete button (with a confirmation
  prompt) on each conversation row in the sidebar sessions list and the
  conversations dropdown. Deleting the active conversation clears the
  chat view and refreshes the sessions list.

- fb5020f: Autonomous tasks now run an independent code-review pass when they reach DONE. If the review requests changes, the task reopens (worktree kept) and the review is left in the task history for the agent to address next cycle; a PASS removes the worktree and keeps the branch. Capped at 3 review rounds.

### Patch Changes

- 0704fc5: Add folder picker to project creation modal

  The "Register New Project" modal in the Projects tab used a plain text input
  for the working directory path. It now uses the existing `FolderPicker`
  component (already used in project settings, agents, and plugins tabs), giving
  users a "Browse..." button to navigate the filesystem visually instead of
  typing the absolute path by hand.

## 0.4.2

## 0.4.1

## 0.4.0

## 0.3.6

### Patch Changes

- 219ade5: Web UI: tool use blocks are now collapsed by default. The compact header shows the tool name, a smart one-line arg preview (basename for path-like args such as read/write, the command for shell tools, else truncated JSON), a neutral outcome hint (spinner while running, then line count or byte size of the result), and a chevron. Clicking expands the full pretty-printed args and result. Reuses the existing `<details>` accordion pattern; no bridge/harness changes.
- 59d3703: VSCode sidebar no longer exposes the Projects (autonomous tasks) entry point. Projects is scheduler-driven, and the VSCode surface never boots the scheduler, so the button was misleading there. It's now gated to the sidebar layout (web/desktop) only — the same gating already applied to the Scheduler settings tab.
- 08126cf: Fix: model "thinking"/reasoning blocks now appear live during streaming, not only after reloading a past conversation. The harness loop already emitted `onThinking` and persisted the parts, but the surfaces (web server, VSCode sidebar) never forwarded the event and the bridge contract had no `thinking` message, so live turns silently dropped it. Added a `thinking` event to the `HostToView` contract and wired it through both surfaces and the webview reducer.
- cf07a9d: Replace emoji icons with lucide-react across the whole webview UI (chat surface + all settings/scheduler/projects tabs). Icons are SVG that inherit `currentColor`, so they follow the theme (light/dark) and render consistently across platforms — unlike the previous OS-dependent emoji. Icon choices are centralized in a single `icons.ts` module. Also removed the now-unused `@vscode/codicons` dependency from the VSCode extension (it was a dead CSS import; the extension renders the shared webview UI), so the whole product uses one icon system. Icon-button colors were adjusted so the new SVG glyphs stay legible on dark cards.

## 0.3.5

## 0.3.4

## 0.3.3

## 0.3.2

## 0.3.1

## 0.3.0

## 0.2.5

## 0.2.4

### Patch Changes

- 287021a: Improve FolderPicker UX: center and constrain max height to 50vh, increase z-index to 999999 for proper panel layering, and integrate FolderPicker on the Agent settings working directory input.

## 0.2.3

### Patch Changes

- 1a3ecbd: Integrate visual filesystem directory picking (FolderPicker component on frontend, /api/fs/ls Hono route on backend) for intuitive project and local plugin path selection.

## 0.2.2

### Patch Changes

- 77d3d8a: Extracted shared static types into caretaker-types leaf package to resolve the cyclic workspace dependency between caretaker-cli and webview-ui.

## 0.2.1

### Patch Changes

- 254fba9: Extracted shared static types into caretaker-types leaf package to resolve the cyclic workspace dependency between caretaker-cli and webview-ui.
