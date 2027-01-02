# caretaker-cli

## 0.69.0

### Minor Changes

- 9ac73ce: Settings → Providers says when an ACP agent (Claude, Codex, Antigravity…) is older than the version in the official registry, with a button that updates it and keeps your own arguments. Until now a provider stayed on the version it was added with and nothing said so: one reason why new models could be missing from its list. Open chats use the new version from their next message.
- 56a1036: A chat that coordinates tasks keeps the agent's own tools and permissions. It is told to leave the changes to the project to tasks, but it can write in its own folder (memory, notes), run commands, and do something itself when you ask. To be asked first, set those tools to "Ask" on the agent.

### Patch Changes

- 8d14aee: The planner of a task no longer stops halfway with an ACP agent such as Antigravity. Simple shell commands that only read (`ls`, `grep`, `cat`…) are let through, in a chat that coordinates too, because some agents have no other way to look into a folder; and when caretaker refuses a call and the agent ends its turn there, it is told who refused and goes on.
- 28673a2: A chat that coordinates is told that, for a small and clear change, it can start the task with its steps and without the planning phase.
- f2de471: Collapsed tool calls in the chat and the task log show a short localized label, a fitting icon and a readable summary (`Read  CHANGELOG.md:1–80`, `Delete task  shop-3`) for known tools, including those of Claude Code, Antigravity and Codex; the raw name and full arguments stay in the tooltip and the expanded block. Result sizes are localized too.
- 9cf2de9: Dependencies: `js-yaml` 4.3.3 and `glob` 15.0.20, which fix three published security advisories. Caretaker itself never calls either library: they come in through the store and the build tools.
- 0db1bbb: The supervisor no longer stops the git commits of autonomous tasks because it "cannot verify the branch". caretaker now tells it what kind of run it is judging (a chat, a chat that coordinates, a task and its role, a scheduled service) and how git is set up there: the worktree, its branch and the one checked out at that moment. It also judges a scratch script in `/tmp` by what it does, when its text is in the command, instead of stopping it for being outside the folder. An ACP agent that supervises no longer believes that the project is not a git repository.
- @hyperwindmill/caretaker-protocol@0.69.0

## 0.68.0

### Minor Changes

- 7424463: In a browser or on the phone, voice mode can use the device's own speech recognition and voices instead of the configured engines: two options in Settings → Voice, off by default and kept on each device. When the device's do not start, the configured engine takes over.

### Patch Changes

- 3d57e4b: Voice conversation works out when you stop speaking on an iPhone too, both with the phone's own recognition and with the configured engine. While the device's recognition listens, the words it understands are shown above the message box, and a line says when it heard nothing and the configured engine takes over. There you also see who is listening or speaking: this device or caretaker.
- @hyperwindmill/caretaker-protocol@0.68.0

## 0.67.0

### Minor Changes

- 02031ce: On a phone the page stays still: it is not dragged, does not bounce and is not enlarged when a field is touched, and with the keyboard on the title stays in sight. In the installed app the pinch is off too; in the browser it still works. An image attached to a message opens on the whole screen, where a tap enlarges it.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.67.0

## 0.66.1

### Patch Changes

- 8963c96: The web server no longer refuses a phone that asks for the app's icon without saying which browser it is: over an `https` name, such as a Tailscale one, "Add to Home Screen" could leave the app without its icon.
- @hyperwindmill/caretaker-protocol@0.66.1

## 0.66.0

### Minor Changes

- 6b566bd: The Caretaker inside the desktop app can be opened from a phone. **Settings → Desktop → From your phone** gives the app a port that stays the same, in place of a new one at every start, so that `tailscale serve` or a proxy of yours can point to it. The app still answers only on its own computer.
- 3809a45: The web app can be installed on a phone, and notifications can arrive also with it closed (Settings → General → On this device also when Caretaker is closed). It needs HTTPS.
- 82f09b3: The web app can be used from a phone. On a small screen the sections and the lists beside them (chats, saved canvases, settings) are a menu that opens from a button and closes once you choose, instead of taking most of the width. A task's checklist opens at a tap, and the rows of buttons that went out of the screen, Send included, go on a second line. Under the message box the choices (voice, supervisor, reasoning) share one line, with the buttons on the next.

### Patch Changes

- 30cfc1d: On a new chat, the folder button and the agent, mode and branch selectors beside it have the same height.
- @hyperwindmill/caretaker-protocol@0.66.0

## 0.65.1

### Patch Changes

- 7dbc906: Refreshing a plugin source from git brings the new commits: an already cloned source stayed at the version of its first clone, with no error.
- @hyperwindmill/caretaker-protocol@0.65.1

## 0.65.0

### Minor Changes

- 55c2642: When an agent uses a plugin's tool, every page of that plugin that is loaded gets the call, not only the page the tool names. A plugin that draws in the chat's panel while it is open, and behind the chat while it is closed, can now show what the agent asks for in both.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.65.0

## 0.64.0

### Minor Changes

- 4bc10f9: Long conversations are compacted for the model. When one reaches the threshold (40% of the model's context window by default), caretaker leaves out the results of old tool calls or, when that is not enough, puts a note written by the model and your own messages in place of the older part, and the agent goes on. You keep the whole conversation. The threshold is a percentage of the window or a number of tokens, in Settings → General, and each agent can have its own, which editing the agent in the terminal leaves as it is. It is shown next to the context percentage, which also says when a percentage cannot work because the window of the model is not known. In the web and desktop chat you can compact at any time from the context bar or with `/compact`. It works for chats, Telegram, services and autonomous tasks; external agents keep doing it by themselves.
- 6ec76e0: In the web GUI and the desktop app the panel on the right of the chat has a first tab, **Details**: where the conversation works, with its branch and worktree, whether the agent works on the spot or coordinates tasks, its container, how full the context is, the canvases you closed and the agent. The title bar and the row under the message box keep only what you need at a glance. The panel has one width for all its tabs, the one you drag it to, and can be closed.
  
  Extensions can add a section to it, with the new point `ui.panel`. `ui.backdrop` works as before, and a page can tell whether the panel is on screen, so that a plugin can use both. The menus of `ui.composer` are now in the panel instead of above the message box.
- c32762b: Chats in Docker, off by default, in the settings of an agent: its commands run in a container, one for each chat, that sees only the chat's folder and the agent's own. It takes the project's image, or the agent's; network access can be turned off. Web and desktop chats, for agents that caretaker runs itself; everywhere else such an agent is refused instead of running on the host.
- 4c21a72: A new conversation can work in a git worktree of its own, in the web GUI and the desktop app: a branch made from the last commit of its folder, where the project's bootstrap commands run first, in the chat's container when it has one. Your folder stays as it is. **Close the worktree** in the panel beside the chat commits what is left, runs the teardown commands and removes it, keeping the branch; archiving or deleting the conversation does the same. Every conversation in a repository now shows the branch it is on.
- 1333a00: The context percentage of a chat is right in more cases. Reasoning tokens are no longer counted twice. External agents (ACP) show what they report of their own context instead of the sum of a turn's requests, and nothing when they report nothing. The size of the window is asked of the server that runs the model (Anthropic, OpenRouter, Ollama with the size it actually loaded, vLLM and others), then looked up on models.dev for that provider. The bar also moves while the agent works, and `get_agent_context` gives the percentage of the context, not of the whole run.
- 1f00709: After a conversation is compacted, the agent can search and read the original with a new tool, `read_conversation`, when the note lacks a detail. `/compact` now works in the terminal, in VSCode (with **Compact now** too) and in editors that use `caretaker acp`, which draw the compaction where they know how. The terminal's context line says at which point the conversation is compacted, or why it is not.
- ba8024a: A model that goes round in circles is stopped. When it keeps writing the same text, the same reasoning or the same piece of a command, or makes the same call 20 times in a row with the same result, caretaker ends the turn, closes the connection to the provider and says why. The repeated part is not kept in the conversation. In a task it counts as a cycle without progress. It works with the models reached through an API (Ollama, OpenAI, Anthropic and the others), not with Claude Code and ACP agents.
- 9cfb65b: The work a conversation did in its git worktree can be merged into its folder, or put in a pull request (on GitLab a merge request), from the panel beside the chat: also after the worktree was closed. What is not committed yet is committed first. In the web GUI and the desktop app.
- 8bd7a21: A conversation that has already begun can move into a git worktree of its own, go back to its folder and return to the worktree: from the panel beside the chat, or by the agent with the new tools `mcp__worktree__*`, off until you turn them on. Native agents only, in the web GUI and the desktop app.

### Patch Changes

- 56da0f1: A task cycle stopped at its time limit says so in the thread, and where to raise it, instead of "This operation was aborted". It now counts as a cycle without progress, so after five in a row the task is paused: before, a model too slow for the limit started over for ever. The npm page presents caretaker as it is today.
- bc5a249: Docker isolation of tasks: a sub-agent's commands run in the container of the agent that called it, git hooks written in the container are never run on the host by the automatic commit and push, and a command stopped by a timeout or by Pause is ended inside the container too. An ACP agent in a container is always put in a mode that asks before it runs a command.
- 3641a35: The file tools refuse symbolic links that lead outside the working directory and the agent's folder. `glob` and `grep` leave out what is behind such a link, and no longer climb out with a `..` or absolute pattern. `delete` and `move` act on the link itself.
- 5ee8997: A model that repeats a few words over and over is stopped after about 1000 characters instead of 8000.
- @hyperwindmill/caretaker-protocol@0.64.0

## 0.63.0

### Minor Changes

- c206b06: Conversations can be archived: they move to a closed group at the bottom of the list, where you can open, search and restore them, and writing in one takes it out. In Settings → General you can have conversations without a message for a number of days archived, or deleted, by themselves. Pinned ones are never touched. Off by default.
- c55a4a4: The web and desktop apps have a light theme. Settings → General chooses between light, dark and automatic, which follows your system and is the default. Canvases and plugin pages follow it too, and the logo there is the round one; messages stand out in white on a light grey background. In VSCode, light editor themes are easier to read.
- f9bc034: A finished task can be opened as a GitHub pull request or a GitLab merge request, from its page or from the chat that started it. The title and description are written by the agent, or prepared from the task, and you can change them before you confirm. Official domains are recognised by themselves; for your own server choose the service in the project's settings. It uses the project's token, or `gh` / `glab` when they are signed in. Caretaker then follows the request: its checks, conflicts and new comments are on the card and can be sent back to the task, whose new commits then reach the request by themselves; when it is merged on the site the task counts as merged and its chat goes on. `gh` and `glab` can also be signed in through a variable, such as `GH_TOKEN` or `GITLAB_TOKEN`.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.63.0

## 0.62.0

### Minor Changes

- 52d1532: Images attached to a message now reach ACP agents that accept them, in chats, queued messages and Telegram. When an agent does not accept them, the answer says so and the agent gets the path of the file. Other attached files go to ACP agents as a path too, instead of being lost.
- f5e76b1: Agents can show a plan and a checklist beside the chat. A plan is a canvas with phases and an **Approve and go ahead** button, which sends the agent your approval; if the plan changes afterwards, it asks again. You can also ask for changes with notes, or discard the plan. One plan at a time waits for an answer in a conversation. While the agent works, the phases of the plan, or the items of a checklist for work without one, show at once what is done and what is in progress. The tools (`plan_*`, `checklist_*`) come with the agent's Canvas setting, for native agents, ACP agents and Claude Code.
- 799a748: Chats can go on by themselves. One that coordinates tasks wakes up when a task it started finishes, is blocked or makes no progress: the agent reads the result and tells you, or asks what is missing, also with no page open. Any agent can ask to be woken after some minutes (the `mcp__wake__*` tools, off by default): pending wake-ups are above the message box, can be cancelled, and survive a restart. After 10 turns in a row without a message of yours the agent stops and waits. Tasks started by a chat have no notification of their own: the chat's is enough.
- e6288c8: A chat in a project can coordinate instead of working: choose **Coordinate tasks** when you start it, and the agent hands every change to autonomous tasks, passes them what you write, word for word, and reads you the results, without touching files or running commands. Each task has a card in the chat with its state. These tasks start at once, and at most two of their cycles run together (Settings → General). Tasks of a project that is not a git repository now run one at a time. In the protocol, a task has `origin` and a task message `note` and `ownText`.
- 0cfb2c3: "Coordinate tasks" can be turned on and off in an open conversation, from its title bar. With it off the agent works itself again, while the tasks it started go on and still wake the chat.
- aa55e20: A chat that coordinates tasks can propose to merge the work of a finished one: the card gets a button that merges its branch into the project's folder, and only that click does it. A conflict, uncommitted changes, a hook or a remote that refuses leave everything as it was, and the card says why. Once merged the chat goes on, so new tasks start from that work.
- f74c5d5: The page of a task has a button that opens the chat it was started from, and one that shows its objective, formatted, without going into the edit page.

### Patch Changes

- 136531a: Antigravity reaches the tools of an MCP server through a tool of its own, `call_mcp_tool`. Those calls are now recognised as the tool they stand for: the task, merge and canvas cards, the pre-approval of Caretaker's own tools and `memory_read` work with it, in new conversations and in those saved before.
- f89a125: External agents (ACP) can open the memories they are shown: with memory on, every new conversation gives them the `memory_read` tool, which is never asked for confirmation. Before, they only saw the titles.
- d25575f: With Antigravity 1.3.0 the cards of tasks (with the button to merge), canvases and plans appear in the chat again. That version reports a one-line summary in place of a tool's answer; Caretaker now uses the answer its own tool gave.
- 9a7e791: External agents (ACP): an MCP server that does not answer is left out of a new conversation, and the chat says so. Before, it was passed anyway, and an agent such as Antigravity waited for it and then refused to answer at all.
- d26a404: In a chat that coordinates, an Antigravity agent can use Caretaker's own tools again: starting a task, writing to it or proposing a merge no longer goes to the supervisor or to a confirmation, nor is it refused as if it were a command. The same holds for canvases, plans, wake-ups and plugins, and for the planner of a task. A call is recognised by the agent's own wrapper, so another tool cannot pass for one of Caretaker's.
- 6cfcb4e: The open list of every menu is readable: "Work here / Coordinate tasks" in the title bar showed white text on white.
- Updated dependencies [e6288c8]
  - @hyperwindmill/caretaker-protocol@0.62.0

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
- @hyperwindmill/caretaker-protocol@0.61.0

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
- @hyperwindmill/caretaker-protocol@0.60.0

## 0.59.1

### Patch Changes

- 9c5a674: The guided setup of `caretaker acp` works in JetBrains IDEs: caretaker opens it in the browser itself, instead of asking the IDE to run a command that it ran without caretaker's own arguments (`node: bad option: --setup`).
- @hyperwindmill/caretaker-protocol@0.59.1

## 0.59.0

### Minor Changes

- f347b22: New provider type, **Anthropic API (Claude)**: Claude models with your own API key, and other servers that speak the Anthropic Messages API, with caretaker's own tools, prompt caching and thinking. The endpoint of a provider can now end in `/v1`, as the form's own example did: it used to give a wrong address.
- 5209807: New provider type, **Gemini (Google)**, through Google's OpenAI-compatible endpoint: caretaker gives back the signatures Gemini 3 asks for with its tool calls, and tells its parallel calls apart. It has not been tried with a real key yet.
- 7bda076: New provider types, **OpenAI** and **Grok (xAI)**, through the Responses API: OpenAI's newest models accept tools only there. They come with reasoning summaries, prompt caching and images, and nothing is stored on the provider's side. Other OpenAI-compatible endpoints stay as they are. Grok has not been tried with a real key yet.
- 2de4350: New provider type, **OpenRouter**, with its address filled in. Models get their reasoning back after each tool call, Claude models use prompt caching, and a failure in the middle of an answer is reported instead of passing for an empty one. It has not been tried with a real key yet.
- 8730259: Zed and JetBrains (`caretaker acp`) now show who answers the confirmations of a conversation: **Ask me** or **Supervisor**. With the supervisor, what is clearly part of your request runs, and the rest is asked in the editor with the reason of the doubt.
- 4df0553: Supervisor mode in the web and desktop chat: a second model answers the "Ask" confirmations in your place. What is clearly part of the requested work runs, with a mark on the call; anything else asks you as before, with the supervisor's reason on the card. Off by default: turn it on next to the message box, choose who supervises (an ACP agent such as Claude can too) and write your own rules in Settings → Supervisor.
- bfa0690: The supervisor can work in scheduled services too (heartbeat, Telegram, email triage), with a switch of its own, off by default. What it does not approve does not run. Only the instructions of the service count as the owner's permission, never the text of an email; on Telegram, only what an allowed person wrote and did not forward. There the refused calls are listed in the chat, and the owner can allow one by answering. Without it, services run as before.
- 9447275: The supervisor is kept ready, and a light next to the message box says so. When an ACP agent such as Claude supervises, its program now starts before the first confirmation, not at each one, so an answer comes in about 2 seconds instead of 6 to 8. Every judgement still starts from an empty conversation. The light is grey while it warms up, green when it is ready, blue while it checks a request, and yellow, with the reason, when it does not answer. An ACP agent whose command does not exist now fails at once instead of leaving the chat waiting.
- b79a63d: The supervisor can work in autonomous tasks too, with a switch of its own, off by default. There nobody can answer a card, so what it does not approve does not run, and neither does a call it could not judge: the agent is told why, and the refused calls are listed in the task, where the owner can allow them in a message. Three refusals in a row, or ten in a cycle, block the task. Without it, tasks run as before.
- 883c8e4: A tool call is shown while the model is still writing it, with its size and its last lines, in the web app, the desktop app and VSCode. A very long command used to leave the chat looking frozen until it was complete. Stop, pressed while the model writes, no longer ends in an error message. The card for a request too long for the supervisor says how long it is.

### Patch Changes

- 64e83ec: Answers that arrive broken no longer pass for good ones, with every API provider. A tool call whose arguments were cut off is not run: before, it ran with empty arguments. A connection closed halfway stops the run with an error, and an answer that reaches the output limit says so. Rate limits, overloads and server errors are retried up to three times. Conversations with interrupted tool calls, repeated call ids or images from parallel tools are sent in the order the providers accept. With the Anthropic API, MCP tool names with characters it refuses now work, and a `<think>` tag quoted in an answer stays in the text.
- 1421166: Printing a canvas, or saving it as PDF, gives a proper page: its own margins and text sizes, backgrounds and colours kept, charts drawn at the width of the sheet. In the desktop app backgrounds were lost, light text on dark came out faded and some charts were empty.
- f6c49a5: Tool confirmations: a tool set to "Ask" on a sub-agent now asks even when the main agent does not have it on "Ask" (before, it ran without a word), and so does every permission request of an ACP sub-agent. The confirmation card shows the whole arguments of the call instead of their first 400 characters.
- c890dbf: In autonomous tasks the supervisor is told never to stop a git commit. What is chained to it, such as a push, is judged as before.
- @hyperwindmill/caretaker-protocol@0.59.0

## 0.58.0

### Minor Changes

- a71f9ed: Canvas: an agent can show a plan, a checklist, a report or a small interactive page in a panel beside the chat (web and desktop app). It writes Markdown or HTML, caretaker gives it its own style, and the page runs isolated, with no access to the network or to caretaker. Canvases have tabs, can be renamed, copied, printed or saved as PDF, and downloaded; pin one to keep it in the new Canvas section, where every agent can read it, for example as the style to follow. The tools are on for new agents and off for the existing ones, and ACP agents can use them too, with the same Off, Allow and Ask.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.58.0

## 0.57.0

### Minor Changes

- 16c1f59: `caretaker acp --setup` works without a browser: over SSH, or on Linux with no graphical display, it opens the terminal interface to add a provider and an agent. With a browser, type `t` in the terminal to switch to it.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.57.0

## 0.56.0

### Minor Changes

- abdd548: `caretaker acp` can be set up from the editor. With no agent to talk to yet, the editor offers "Set up caretaker", which opens caretaker's settings in the browser to add a provider and create an agent, and the conversation starts when you press Done. The same command is `caretaker acp --setup`.
- 9592be2: New `caretaker config jetbrains` command: adds your caretaker agents to the AI chat of the JetBrains IDEs (IntelliJ IDEA, PyCharm, WebStorm and the others), next to `caretaker config zed`.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.56.0

## 0.55.0

### Minor Changes

- de928ce: New `caretaker acp` command (experimental): use your caretaker agents from Zed, or another editor that speaks the Agent Client Protocol, in the editor's own agent panel. `caretaker config zed` adds it to Zed's settings. Choose the agent from the panel, answer permission requests there with the change shown as a diff, and find the conversation in caretaker too.

### Patch Changes

- 618a6e2: Streamed replies no longer cut an emoji in two between pieces. In Zed, the text on both sides of such an emoji went missing.
- @hyperwindmill/caretaker-protocol@0.55.0

## 0.54.0

### Minor Changes

- 515c4c5: Caretaker speaks Italian as well as English, in the web interface, the desktop app and the VSCode sidebar. The language is picked in Settings → General and applies at once; left on Automatic, it is that of the browser or of VSCode. The tray menu and what the Telegram bot itself says follow the chosen language too. Prompts, what agents write, logs, the terminal interface and the API stay in English.
  
  Errors and the notes caretaker writes in a task keep their English text and now carry an optional `code` and `params`, so that a client can show them in another language. Plugin pages know the language through `useLanguage()`.
  
  The navigation column on the left is a little wider, to fit the longer names.
  
  The agent behind a Telegram bot now reads an English line, no longer an Italian one, when a message has images and no text.
- 82660d0: A plugin's menu above the message box now remembers its last choice for each agent, instead of one for all agents. A plugin can keep the old behaviour with `"remember": "all"` on the menu.
- d07d735: Thinking blocks remember how you left the last one: close one and the next ones start closed, open one and they start open.

### Patch Changes

- Updated dependencies [515c4c5]
  - @hyperwindmill/caretaker-protocol@0.54.0

## 0.53.0

### Minor Changes

- afb8d76: Larger text in the web GUI and the desktop app: the chat and its message box go from 13px to 16px, everything else is one or two pixels larger, and the conversation column is 20% wider (864px). The VSCode sidebar keeps its compact sizes.
- 26850a5: The web and desktop chat sidebar groups conversations by the date of their last message. Groups can be closed, and the choice is remembered. A conversation can be pinned: it stays in a Pinned group at the top, whatever its date.

### Patch Changes

- 50b06c1: The task list on the Projects screen has a Project column, so with the "All" filter you can tell which project each task belongs to.
- @hyperwindmill/caretaker-protocol@0.53.0

## 0.52.0

### Minor Changes

- 3992dcf: Conversations are now a centred column of at most 720 pixels, in chats, task threads and run logs. The background keeps the full width, so on a wide window a plugin's companion stands beside the messages instead of behind them.
- 00faa28: You can keep writing while the agent works. Messages wait in a queue above the message box, where each can be removed until it is sent, and go out together at the agent's next step (as soon as the turn ends with Claude Code `-p` and with ACP agents that do not accept messages mid-turn). Stop puts the ones not sent back in the message box. In the web and desktop apps, the VSCode sidebar and the TUI.

### Patch Changes

- bce1f9a: Long unbroken text in a thinking block, such as an agent's list of tools, now wraps instead of adding a horizontal scrollbar to the whole chat.
- @hyperwindmill/caretaker-protocol@0.52.0

## 0.51.0

### Minor Changes

- 281a5b0: Typing `/` in the chat opens a menu with the commands and skills of the agent's active plugins, in the web GUI, the desktop app, the VSCode sidebar and the TUI. Skills can now be launched by hand: `/skill-name request` loads the skill at once instead of leaving the choice to the model. Slash commands, which only the TUI expanded, now work on every chat surface. The conversation keeps what you typed.
  
  For an ACP agent the menu lists the commands the agent itself advertises, with their argument hints; a new chat offers the last list that agent sent. Its commands now also work in the first message of a chat, or when caretaker has memories to add: they are sent on their own, because the agent only recognizes a command at the start of the prompt.

### Patch Changes

- 2b1970f: Starting `caretaker` no longer prints YAML warnings about a plugin's skill, agent or command whose frontmatter has an unquoted `{{ placeholder }}`, nor the `[shell-env] Probed …` line, which went to standard output and so also ended up in `caretaker run --output json`. A shell probe that fails is still reported.
- dfd0b4f: Security updates of third-party packages, among them `hono`, `@hono/node-server`, `ws`, `mailparser` and `cross-spawn`. No change in behaviour.
- @hyperwindmill/caretaker-protocol@0.51.0

## 0.50.0

### Minor Changes

- 9fc09c3: The project dropdown of the Projects screen has an "All" entry that lists the tasks of every project together. Creating a task from there asks for its project.
- ca44b22: The command is now `caretaker`. `caretaker-cli` stays as an alias, so existing scripts, MCP configurations and the caretaker-tasks board keep working. `caretaker config claude` registers `caretaker mcp` for new setups. If another program already installed a `caretaker` command, npm refuses the install with `EEXIST`: remove that program first.
- d13d866: Plugins can now extend caretaker's own interface. A plugin declares its extensions in `.caretaker-plugin/extensions.json`: a scene behind the chat (`ui.backdrop`), a page with its entry in the menu (`ui.view`), a choice above the message box (`ui.composer`) and a tool the agent can call (`agent.tool`). Its pages can also follow the state of the session, add instructions for the agent, and read or change the files they declare. Pages run isolated in a sandboxed iframe, caretaker supplies React to those that ask for it, and nothing runs until you confirm what the plugin may do in Settings → Plugins. Web GUI and desktop app only.

### Patch Changes

- @hyperwindmill/caretaker-protocol@0.50.0

## 0.49.2

### Patch Changes

- f8a920b: Security: the web server's main port now refuses requests and WebSocket connections that come from another web site. Before, a page open in the same browser could reach it. The app itself, the desktop app, programs that are not browsers and `https` reverse proxies that pass the public host name on keep working; a server opened over plain `http` on a public domain name, or a proxy that rewrites `Host` without setting `X-Forwarded-Host`, needs the new `caretaker-cli web --allowed-host <name>` or `CARETAKER_ALLOWED_HOSTS=<name>` (for the Docker image).
- @hyperwindmill/caretaker-protocol@0.49.2

## 0.49.1

### Patch Changes

- 8e240fb: caretaker-tasks board: on Windows, a cycle started through an npm `.cmd` script (such as `claude.cmd`) no longer fails at once. The script's path is now quoted instead of escaped, so `cmd.exe` finds it.
- @hyperwindmill/caretaker-protocol@0.49.1

## 0.48.0

### Minor Changes

- edb5759: Caretaker is now released under the MIT license (previous releases, up to 0.47.0, were FSL-1.1-MIT). The orchestration protocol, the project and task API description and the task phase rules moved to the new `@hyperwindmill/caretaker-protocol` package, which the CLI and the `caretaker-tasks` board now use; behaviour is unchanged except that an orchestrator message under an unknown approval policy now waits for approval, as the board already did.

### Patch Changes

- 2d9cba1: caretaker-tasks plugin: a new `project-setup` skill gets the `project-coordinator` skill to a Claude Project's coordinator, whose cloud session has no locally installed plugin. Run on your computer, it builds a small `caretaker-tasks-coordinator` plugin from the installed one and saves it to your claude.ai account.
- Updated dependencies [edb5759]
  - @hyperwindmill/caretaker-protocol@0.48.0

## 0.47.0

### Minor Changes

- 1d465e1: caretaker-tasks board: a project can be worked on by a Claude Project ("Worked on by a Claude Project" in the project form). The board then starts nothing for its tasks (no Run, no Auto-run, no worktree, container or bootstrap), still shows and edits them, and offers "Copy brief for the project" in place of Run. A new `project-coordinator` skill lets the Claude Project's coordinator keep those tasks on the board.

## 0.46.0

### Minor Changes

- 7c78662: caretaker-tasks board: tasks are created and edited on the board itself, with no Claude session spent on it. New task, under the task list, takes the project, title, objective, checklist and whether to start now. Edit, in the task header, changes the title, objective and checklist while no cycle runs on the task; a checklist line left as it was keeps its tick.

### Patch Changes

- 7c78662: caretaker-tasks board: the task list shows only the projects that have a task to show; the others stay in Projects.

## 0.45.0

### Minor Changes

- db5d914: `caretaker-cli run --read-only --sdd`: a read-only run that may still write Markdown files, the planner's SDD mode. The caretaker-tasks board uses it for a project's "Specs while planning", and now also builds a Dockerfile given as a project's image.

### Patch Changes

- fe9ed39: Orchestration protocol: the `version` sent at registration is documented, with the `-tasks` suffix the caretaker-tasks board uses. The board now speaks the protocol and serves the same project and task routes; a test keeps its copy of the API description current.

## 0.44.0

### Minor Changes

- fabfac7: `caretaker-cli run --docker-container <name>` runs the agent's shell commands inside a container the caller keeps running, with the working directory mounted at the same path: the isolation autonomous tasks already had, for one-shot runs (native and Claude Code agents; ACP agents are refused). Docker isolation also no longer assumes POSIX host paths: a Windows drive path is mounted and used inside the container as `/c/…`, and the Claude Code hook quotes its paths, so a working directory with spaces works. The Windows path handling has not been run on Windows yet.

## 0.43.0

### Minor Changes

- cabe544: `caretaker-cli run` can be driven by another program: `--dir <path>` runs in that directory instead of the agent's own, `-` as the prompt reads it from standard input, `--read-only` lets the agent read and search but not write or run commands, and `--unattended` lets agents on an external runner (Claude Code, ACP) approve their own tool calls.

### Patch Changes

- b1244fe: The `bash` tool now runs each host command in its own process group: a timeout or a Pause ends everything the command started, and the call returns even when a leftover process still holds its output (a test runner left behind used to keep a task cycle running for hours). Members that ignore SIGTERM get SIGKILL after 2 s, and commands still running are killed when caretaker exits.
- 3daa38a: The planning phase is read-only in two cases where it was not: a planner on an ACP agent whose own permission mode never asks (Claude Code with `auto` as default mode) is now switched to a mode that asks, and a sub-agent dispatched by a planner inherits the planner's restrictions instead of using its own tools. `caretaker-cli run --read-only` follows the same rules.
- ff15561: A task whose cycle was interrupted by a stop (shutdown, crash, killed process) no longer stays locked forever: when the web server starts, the scheduler releases it, marks the interrupted cycle aborted and notes it on the task, and the task resumes on the next tick.

## 0.42.0

### Minor Changes

- 45ca2e3: MCP server tools now follow the same off / allow / ask policy as every other tool. In the agent's tool picker each enabled MCP server has its own group with an "All tools" entry and its tools listed live, so you can enable single tools or ask for confirmation before each call. Agents that already had a server ticked keep all its tools (shown as "All tools: Allow"). The web and desktop tool picker is now a multi-column grid with the name and its Off / Allow / Ask control side by side, a filter and bulk buttons, and no inner scroll box. Also fixes "ask first" on the task and email tool namespaces, which never asked.

## 0.41.0

### Minor Changes

- 7e87323: Projects: share team settings through `.caretaker/project.json` in the repository. Registering a project imports bootstrap/teardown commands, Docker image, run budget and phase gates from the file; an opt-in "Keep in sync" checkbox writes them back on save, and the edit form offers Reimport when the file has changed. A new Import button fills Repository URL from the directory's `origin` (SSH converted to HTTPS, credentials stripped).

## 0.40.0

### Minor Changes

- ee66dc9: Projects can define `teardownCommands`, run once before a task worktree is removed (task done, discard, deletion) to release what `bootstrapCommands` set up. Failures are noted on the task and never block the removal.
- 66abdb5: Every path that removes a task worktree now runs the project's `teardownCommands` first, exactly once, in order: task DONE (heartbeat and review finalize), manual discard (endpoint and MCP tool), and task deletion. Teardown failures are recorded as a system message on the task and never block the removal. On discard, teardown and container removal moved after the gating push, so an aborted discard keeps the resources with the worktree.
- 7b1cfe0: `runTeardown` runs a project's `teardownCommands` in order, in the task container when there is one, never throwing and never stopping at a failure. Host entries run in their own process group with a 5-minute per-entry timeout; on timeout the whole group is killed, so a hung command cannot stall the scheduler. `discardWorktree` gains a `beforeRemove` hook used by the removal paths to run teardown after the push, before the worktree goes.

### Patch Changes

- d7fda18: Teardown now revives a stopped task container before running `teardownCommands` (discard and delete are exactly the paths where the container is no longer ensured by a tick), records a clear skip message when the container is gone or cannot be started instead of failing every entry with a confusing exec error, and reports an in-container timeout as "timed out" rather than a bogus exit code.

## 0.39.1

### Patch Changes

- 0593ec3: The task reviewer now reads the messages the task owner wrote in the task thread and follows them (for example "do not run the full test suite"). A review cut short by its time budget no longer counts as a "changes requested" round: the task is blocked with the reason instead, and no round is used up.

## 0.39.0

No changes in this release.

## 0.38.3

### Patch Changes

- e955066: Show the arguments of tool calls made by ACP agents that report a call before its input is ready (e.g. claude-agent-acp): a `Bash` call no longer renders as `Bash {}` in the chat, the task cycle view and the saved session.
- 3f495e1: Fix the saved transcript of ACP agents: a tool result was stored before its call, so a reloaded session showed an `unknown_tool` block next to an empty one. Results are now stored after the call, and sessions saved before this fix are merged on load.
- 271710b: A plugin marketplace that lists a remote plugin (`"source": { "source": "url", … }`, valid in Claude Code marketplaces) no longer fails as a whole with `The "paths[1]" argument must be of type string`: the remote entry is skipped and the local plugins load (#2).
- f527487: A git plugin source whose URL lacks the `.git` suffix no longer fails with `422 Unprocessable Entity` on GitLab (#2): the redirect the server sends for the repository is applied to the whole sync, within the same host only.
- bdacd62: Editing a git plugin source in the web GUI no longer breaks its token with `401 Unauthorized` (#2): the token field starts empty and an empty field keeps the stored token, like the TUI. Tokens already damaged by earlier edits work again on the next sync.
- 03f8959: Secret fields in the settings forms now behave the same way: the field starts empty when editing, leaving it blank keeps the saved value, and an optional secret has a "Remove saved value" button. This covers the provider API key, the plugin source token, the project repository token, the orchestration token and the Telegram, IMAP and SMTP secrets of a service; the plugin source, repository and orchestration tokens could not be removed before. The voice keys are unchanged. The TUI plugin source form removes the token when `-` is entered.
- b1526c9: A project whose working directory is reached through a symlink (on macOS, anything under `/tmp` or `/var`) now maps onto the task worktree instead of a non-existent `../../…` path. This also makes the `task_git` and `task_delete` tests pass on macOS.

## 0.38.2

### Patch Changes

- 284b053: Settings → Orchestration: a long activity list no longer squeezes the configuration form out of sight. The form keeps its full height, the activity list scrolls on its own, and the panel scrolls as one page.

## 0.38.1

No changes in this release.

## 0.38.0

### Minor Changes

- 1c4c00d: Show a notice when a newer Caretaker release is published, with a download link and a one-click update for the terminal CLI. The web GUI and desktop app show a dismissible banner; the TUI prints one line under the logo. Set `"updateCheck": false` in `caretaker.json` to turn the check off.

### Patch Changes

- cb552ac: The update banner's **Update CLI** and **Copy command**, and the TUI's update line, use `pnpm add -g` when the CLI was installed with pnpm, instead of always `npm i -g`.

## 0.37.0

### Minor Changes

- 98a8ce2: Remote orchestration polls again at once while results are waiting to be delivered, and right after a message is approved or rejected, so a chain of dependent commands runs at the speed of the calls instead of one poll interval per step. The poll interval is now the longest wait between polls; the wire protocol is unchanged.
   The demo orchestrator gains an optional `onResult` hook.

## 0.36.0

### Minor Changes

- 5935bb1: Long task lists can be read in pages. `GET /api/tasks/:id/messages` accepts `after` (a message id) and `limit` (1–500), and `GET /api/projects/:id/tasks` accepts `after` (a task's `seq`) and `limit`, so a long thread or a large project can be read through the API port or a remote orchestrator, whose 1 MB result cap would otherwise reject them for good. Without the parameters both routes answer as before. A task message longer than 100 000 characters is now stored truncated, with a visible marker, so a single message can never block a paged read.

## 0.35.0

### Minor Changes

- abe29ca: Remote orchestration: outbound polling client, approval policy, management routes, demo orchestrator, and Orchestration settings tab.

### Patch Changes

- 3e51af2: Preserve projects on disk that are absent from a settings save; deletion goes only through `DELETE /api/projects/:id`.
- a95dc65: A resumed task fast-forwards its branch to the remote one, so commits pushed to it in the meantime are kept; a diverged branch blocks the task instead of being forced.
- 71a025b: Move settings navigation to a vertical left column on the wide sidebar layout.

## 0.34.0

### Minor Changes

- c22e51c: API access for other programs: the web server can serve its REST routes on a second port that requires an `Authorization: Bearer <token>` header on every request. Set the port and create or revoke tokens in Settings → API (or pass `--api-port` / `--api-host` to `caretaker-cli web`). The main port is unchanged.
- 6518041: The project and task REST routes are now described by an OpenAPI 3.1 document at `/api/openapi.json`, with an interactive explorer at `/api/docs`. Settings → API links to it.
- 04388af: A task whose review still requests changes on the last round is now blocked instead of being marked done. The worktree and the branch are kept, and each manual unblock gives the developer one more attempt followed by one more review.
- 90c9c00: Task REST routes for external clients: `POST /api/projects/:id/tasks` now returns the created task (its id and the checklist item ids) and accepts a `status` on each checklist item, and the new `PUT /api/tasks/:id/checklist` replaces a task's whole checklist, like the `task_update_checklist` tool.

### Patch Changes

- 78a19c0: A review that cannot run (provider error, time budget exceeded) now blocks the task instead of marking it done unreviewed. The worktree and the branch are kept.

## 0.33.0

### Minor Changes

- ad71e39: Services: a Run now button starts a heartbeat or email triage run immediately (even when the service is Off), and the Execution Console follows any service run live, cron-started ones included, until its log is saved.

### Patch Changes

- ca56fa5: Email triage: "Max emails per run" now goes up to 200 (the scan window) instead of 50. Only envelopes reach the triage prompt, so the per-call body cap of `email_fetch` no longer applies to it.

## 0.32.0

### Minor Changes

- 9a81397: Add the `email_triage` service: on a cron schedule it lists an email account's unread mail (honouring the allowed-senders list), has one agent classify it into IMPORTANT / INFORMATION / TRASH, emails the report to the configured recipients and only then marks the messages read, so a failed run is retried. Includes a read-only `mcp__email__email_read` tool (peek, never marks read), bridge tokens restricted to named tools, and an "Email triage" form in the Services tab.

## 0.31.0

### Minor Changes

- 619924c: Built-in local transcription (Whisper on ONNX, `sttEngine: 'builtin'`): voice mode can run with no Docker and no transcription endpoint. Model and runtime are downloaded on demand from Settings → Voice.
- 23ad367: `set_workspace` accepts `agent_default: true` to return the chat session to the agent's own working directory.

### Patch Changes

- 3cfdcb9: Memory sweep: Telegram chat sessions (`telegram_<chatId>`) no longer fail to save their digest. The store's id guard rejected the underscore, so every sweep re-ran the model on the same chunk and logged `Invalid session id`.

## 0.30.0

### Minor Changes

- 4302232: Desktop assistant: a global shortcut (or `caretaker-desktop --assistant`) opens the desktop app on a fresh conversation with a configured agent, in voice conversation mode when voice is available. New `set_workspace` builtin moves the current chat session into one of the configured projects for the rest of the session.
- fb1a6af: Built-in local voice (Pocket TTS on ONNX, runtime and model downloaded from Settings → Voice), streaming playback for every synthesis engine, and a per-language pronunciation dictionary.
  
  Listing voice models from the settings form no longer sends the stored API key to an endpoint typed but not yet saved: the stored key only goes to the host it was saved for.
  
  Streamed speech waits for an adjustable playback buffer (Settings → Voice, default 500 ms) before starting and after a stall, instead of stuttering.

## 0.29.0

### Minor Changes

- f5a6e76: Telegram: images are now delivered to agents, and several messages from the same chat become a single reply.
  
  Images (`photo`, and `document` with an `image/*` mime) are downloaded into the session attachment store and ride the turn as attachments, so an agent on an OpenAI-compatible provider can see them. Previously any message without `text` was dropped silently — including a photo with a caption, since Telegram puts that in `caption`.
  
  Messages are accumulated per chat and delivered as one merged turn instead of one agent run per message. An image with no caption waits up to three minutes for a caption, unless the chat flushed recently, in which case it goes out on the next tick because the agent already has the context. Messages arriving while a run is in flight are now held and delivered when it finishes, instead of being answered with a "session already in progress" notice and lost.
  
  Note: `claude-code` and ACP agents receive the merged text but not the images — their runners do not consume prompt attachments yet.

## 0.28.0

### Minor Changes

- 72edc90: Node 22.12 or newer is now required (was Node 20, end-of-life since April 2026). The desktop app and the VSCode extension already ran on Node 24 through their bundled Electron, so only npm installs on Node 20 are affected.

### Patch Changes

- 18ca193: Agent Client Protocol SDK upgraded to 2.x. External ACP agents (claude-agent-acp, Antigravity, …) behave as before, including per-turn token usage for the agents that report it.
- c9b7844: commander upgraded to 15. No change to the `run`, `web`, `mcp` or `config claude` subcommands; unknown commands now also report excess arguments in the error message.
- abebe49: Dependencies refreshed to their latest in-range versions (hono, @hono/node-server, MCP SDK, nodemailer, undici, electron 42.x and transitive packages), clearing most open security advisories. Security overrides are now caret-capped so a fresh lockfile can no longer jump them to a breaking major.
- f35baba: Desktop app moves from Electron 42 to 45 (Chromium update, bundled Node 24.22). Platform floor rises with it: macOS 13 Ventura or newer, 64-bit only (no Windows ia32 or Linux armv7l builds), and no Unity desktop on Linux.
- 618f325: imapflow upgraded to 2.x (now ships its own TypeScript types). No change to `email_fetch`: sender allowlist, unread-on-refusal and `\Seen`-on-delivery behave as before.
- e374f22: TUI renderer (ink) upgraded to 8: less flicker on incremental redraws and better terminal-history preservation on clear. Menus, forms and keyboard handling are unchanged.
- 0a6ad19: Icon library (lucide-react) upgraded to 1.x. Same icons; they are now `aria-hidden` by default, so screen readers skip them as decoration.
- e4d8a98: Markdown renderer (marked) upgraded from 15 to 18 for chat bubbles and `email_send` with `markdown: true`. Rendered output is unchanged apart from insignificant whitespace inside raw HTML blocks.
- 82c975b: nodemailer upgraded to 10.x, closing seven security advisories (address-parser denial of service, DKIM header unfolding, cross-transport TLS servername reuse). No behaviour change for `email_send`.
- 085864e: Security override for `tar` (pulled in by the desktop packager's node-gyp) raised to the patched 7.5.x release.
- 160aa5e: VSCode extension packager (vsce) upgraded to 4. The VSIX contents are unchanged.
- f8b19e9: The VSCode extension now requires VSCode 1.144 or newer (`engines.vscode` and `@types/vscode` raised together from 1.95). Forks that track an older VSCode base may refuse to install it until they catch up.

## 0.27.0

### Minor Changes

- 73db5fd: New native `delete` tool: removes a file or an empty directory inside the agent's working directory, so agents without `bash` can clean up. It is never recursive and refuses the working directory itself. Off by default like every other tool (opt it in from the tool picker). The planner role never gets it, except in SDD mode, where it may delete markdown files only.
- 963c399: New native `move` tool: moves or renames a file or directory inside the agent's working directory, creating the destination's parent directories. It never overwrites: an existing destination is refused. Off by default like every other tool. The planner role never gets it, except in SDD mode, where both the source and the destination must be markdown files.

### Patch Changes

- 0981c22: Changing an agent's provider while its chat was open in the web GUI, the desktop app or the VSCode sidebar no longer runs the new model against the old provider. The selected agent's provider is now re-resolved whenever the config changes on disk. An already-open conversation also picks up the new agent, provider and tool settings on its next turn instead of keeping the old ones until another session is selected; a turn already running finishes on the settings it started with.
- be282d4: Git plugin sources are now cached under `$CARETAKER_HOME/plugin-cache` instead of `~/.caretaker/plugin-cache`. With `CARETAKER_HOME` on a persistent volume (the `caretaker-web` container), the clones used to live in the container's own home and were lost on every recreate, so plugin MCP servers failed with "Connection closed" until a refresh succeeded. Nothing changes when `CARETAKER_HOME` is unset. When it is set, refresh each git source once (or rely on refresh-on-start) to re-clone into the new location. `PLUGIN_CACHE_DIR` still overrides.

## 0.26.1

### Patch Changes

- b6503bb: Autonomous tasks: clearer end-of-cycle instructions so agents call `task_complete` instead of `task_yield` when the work is done. The developer prompt now ends with an explicit three-way choice (complete / block / yield), the `task_yield` and `task_complete` descriptions say when each applies, and `task_yield` on a task whose checklist is all done returns a reminder to complete it.

## 0.26.0

### Minor Changes

- acac694: Autonomous task cycles are recorded as sessions and viewed live with the chat renderer; agents receive handoff notes instead of full transcripts.
  - Every developer, planner and review cycle is a chat session under its agent, hidden from the chat lists and deleted with its task. The task thread shows one card per cycle; clicking a card opens it full pane, live while it runs.
  - Agents get handoffs, not transcripts: history replay and `task_get_state` carry only chat notes, reviews and plans. A cycle that ends without a note gets a host-written fallback.
  - The memory sweep reads task cycles through their closing recap only.
  - Legacy task threads are shown as they were stored.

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

- b2f4274: ACP runner: a signal already aborted before `session/prompt` (a Pause or wall-clock budget landing during session setup) now returns immediately as aborted — previously the abort listener never fired for a pre-aborted signal, the cancel was never sent, and a wedged agent could hang the turn forever.
- 4009239: ACP runner: claude-agent-acp harness notices (hook output emitted as `**Notice:** …` agent text) are demoted to the thinking channel instead of polluting the persisted/spoken reply — whole-chunk heuristic, temporary until claude-agent-acp#1042 provides a `_meta` marker.
- 07f7272: ACP runner: claude-agent-acp harness notices are now detected via the upstream `_meta.claudeCode.kind === 'informational'` marker (claude-agent-acp#1042, landed in PR #1055) — including `info`-level chunks that carry no visible text prefix. The `**Notice:**` whole-chunk prefix heuristic remains as fallback for older pinned adapter versions.
- 29ed86f: ACP agent UI parity: the agent settings forms hide the native tool/plugin pickers, maxTurns, and model listing for ACP providers (model becomes an optional label), and interactive chats now surface a confirmation card for every permission request an ACP agent raises (previously auto-approved because `confirmTools` is empty for external runners), with "always" remembered per tool name in-session.
- eb2e796: Memory recall matches keywords word-by-word: any word of a multi-word keyword fires ("reaper linux" now surfaces on "reaper"), and the full phrase scores higher because every word matches. Whole-keyword substring matching made multi-word keywords stricter instead of looser.

## 0.24.0

### Minor Changes

- f3dd9a0: Memory subsystem step 1: a scheduler memory-sweep loop maintaining a per-session cursor and rolling summary (`session_digests` collection), configured via the new `memory` key (`MemoryConfig` in caretaker-types) referencing the _agent_ that runs the summarize calls — every provider type works, claude-code included, since the sweep launches through the harness loop. Off unless configured; a Memory settings tab (web GUI/desktop) configures it. Sweep failures are isolated per session: a digest save that throws (e.g. a hand-copied session file whose name the store rejects) skips that session instead of aborting the sweep.
- 3039f50: Memory subsystem step 2: the memory sweep's per-chunk call now also extracts durable memories (project/global scope, fact/episode kind, tone-derived importance) into a new `memories` folder-DB collection. Write path only; same model-call count as before. Documentation, architecture notes, and implementation plan updated.
- 88a879c: Memory daemon step 3: the read path. A host-side lexical keyword match on the user message injects a `<memories>` block (top-K titles) into the prelude on every surface, and a new `mcp__memory__memory_read` builtin returns memory bodies on demand — each read increments the memory's recall accounting (`recallCount`/`lastRecalledAt`), the acquired strength signal for future consolidation and decay. Autonomous task cycles receive the project's memories via explicit host-side scope (their worktree never matches the project directory). `memory_read` is auto-included (and hidden from the tool pickers) whenever memory is configured — the same switch as the injected block, so reading is never permission-gated.

### Patch Changes

- 063128b: Design spec and implementation plan for memory subsystem step 1: periodic session-digest daemon (per-session cursor + rolling summary) in the background scheduler.
- effbf5b: Design spec and implementation plan for memory subsystem step 2: memory extraction from the sweep's per-chunk call (combined summary+memories JSON output, project/global scope, kind+importance classification, durable `memories` collection).
- 356a4da: Design spec and implementation plan for memory subsystem step 3: the recall/read path (host-side inverted lexical keyword match on the user message, `<memories>` prelude block with top-K titles, `mcp__memory__memory_read` tool with recall accounting via `recallCount`/`lastRecalledAt`).

## 0.23.0

### Minor Changes

- e7b3202: Project ids are now user-chosen slugs and task ids are `<projectSlug>-<seq>` composites; ids are never reused after deletion. Existing numeric ids migrate automatically and byte-compatibly on first use (worktrees, containers, and managed clones keep their names). `ProjectConfig.id` and `Task.id`/`Task.projectId` are now strings; `Task.seq` and `ProjectConfig.nextTaskSeq` are new fields.

### Patch Changes

- 70ad462: Review fixes on the slug-ids work: project deletion from the settings form no longer races the new referential guard (the DELETE route is now awaited as the single delete path, instead of an optimistic saveConfig that the guard would reject with a spurious error), and `GET /api/tasks/:id/messages` gains the same charset guard as its sibling routes.

## 0.22.0

### Minor Changes

- 546b773: feat(cli): `mcp__email__email_send` accepts an optional `html` body

  `body` stays required as the plain-text part (the fallback clients without HTML
  rendering show, and the part whose absence spam filters penalise); when `html` is
  also given, nodemailer sends both as a `multipart/alternative`. Attachments are
  still out of scope.

- effd83d: feat(cli): `email_send` renders a markdown `body` into the HTML part

  `markdown: true` converts `body` host-side (marked, GFM, one inline-styled
  wrapper div) and sends it alongside the markdown itself as the text part, so a
  formatted mail costs one copy of the content instead of two. Mutually exclusive
  with an explicit `html` — both set the same message part.

## 0.21.0

### Minor Changes

- 4d9b420: Give agents a working email capability — **send and read** — on top of the `email` service record.

  `ServiceConfig` gains the outbound half of an account — `smtpHost`/`smtpPort`/`smtpSecure`/
  `smtpFrom`, optional `smtpUser`/`smtpPassword` when the SMTP credentials differ from the IMAP
  ones — plus the two glob allowlists `allowedSenders`/`allowedRecipients` and the `allowedAgents`
  scope. `smtpPassword` is AES-256-GCM encrypted at rest by `saveConfig`, like `imapPassword`. Each
  half is independently optional: an account can be send-only, read-only, or both, which
  `email_list_accounts` reports.

  Three new builtins let an agent list the configured accounts, pick one by name, send a plain-text
  message (nodemailer) and read the oldest unread ones (imapflow + mailparser, HTML converted with the
  already-present turndown): `mcp__email__email_list_accounts`, `mcp__email__email_send`,
  `mcp__email__email_fetch`. Passwords are never returned by `email_list_accounts`.

  The new runtime dependencies are pinned to nodemailer 9.0.4, imapflow 1.6.5 and mailparser 3.9.14:
  the releases `npm view` reports as `latest` were published the same day and fail the lockfile's
  `minimumReleaseAge` supply-chain policy. Those versions declare exact pins for the shared
  libmime / @zone-eu/mailsplit, so no overrides are needed.

  Reading needs **no new configuration and no scheduler strategy**: an inbound workflow is a
  `heartbeat` service whose prompt tells the agent to call `email_fetch`, and "already handled" is the
  IMAP `\Seen` flag rather than a stored UID cursor. Two treatments of one mailbox are two heartbeats.

  Three host-side boundaries, none of them the model's choice — and all three unrestricted when empty:
  `allowedAgents` decides which agents may use an account at all (a scoped account is _invisible_ to
  the others: unlisted, and naming it reads as "unknown account"), `allowedRecipients` is checked on
  every `to`/`cc`/`bcc` address before any connection is opened, and `allowedSenders` is checked on a
  cheap ENVELOPE pass so mail the agent may not read is never downloaded — refused messages are
  counted, reported, and left unread. Per-call ceilings (50 messages, 200 envelopes scanned, 8000
  characters of body) live in the tool, and both network operations honour `ctx.signal` plus a
  60 s timeout by closing the connection — the harness loop only checks the signal between turns, so
  otherwise a Pause or a task's wall-clock budget could not interrupt a wedged IMAP/SMTP session. Sender filtering is deliberately host-side only: measured
  against GreenMail, IMAP `SEARCH FROM` is not the substring match the spec implies and `OR` returns
  nothing, so a server-side prefilter would silently drop everything on some servers.

  The per-run bridge token now carries the agent id, because a claude-code agent speaks MCP over HTTP
  and has no other way to identify itself — without it the per-agent scoping would be bypassed on
  exactly the surface that matters most, the autonomous task run.

  The tools reach every MCP surface the `mcp__task__*` tools already reach — the stdio
  `caretaker-cli mcp` subcommand and the per-task HTTP bridge — because both are built from one
  shared builder and one prefix filter (`buildTaskMcpServer` is renamed `buildBuiltinMcpServer`
  accordingly). Native agents opt in with `mcp__email__*` in `allowedTools`; the hardcoded
  `mcp__task__*` wildcard in `resolveAgentTools` is generalized to any `mcp__<ns>__*`. The planner
  role cannot send mail on either path (native denylist + claude-code `disallowedTools`); reading is
  read-only and stays available to it.

  The Services settings form gains the SMTP fields, the two address allowlists and the per-agent
  picker; CLAUDE.md and README are updated — the `email` service type is no longer inert
  configuration.

- eb7af25: Rename the **Scheduler** settings surface to **Services** and add an **Email (IMAP)**
  service type. `ScheduledTaskConfig` is renamed to `ServiceConfig` (old name kept as a
  deprecated alias) and widened with `imapHost`/`imapPort`/`imapUser`/`imapPassword`/`imapSecure`.
  The `caretaker.json` key stays `scheduler.tasks`, so existing configs load unchanged.
  `imapPassword` is AES-256-GCM encrypted at rest by `saveConfig`, same as `telegramBotToken`.
  The webview settings tab is renamed from Scheduler to Services (`ServicesTab`, tab id `services`).
  The Services form now supports creating/editing an `email` service (IMAP host/port/user/password/TLS),
  with its own validation and list-card rendering; it requires no agent and is never ticked by the scheduler.
  CLAUDE.md and README.md are updated to describe the Services tab, the `email` service type, and the
  `imapPassword` secret in the encrypted-at-rest list.
  Fixed post-review: an email service now always persists `agentId: ''` (matches the type's own
  documentation), the list card no longer double-prints the `@` in the user/host pair, and a leftover
  "Toggle task active state" title reads "Toggle service active state".

### Patch Changes

- 6c64f44: chore: add `docker-compose.mail.yml`, a local IMAP server for exercising the **Email (IMAP)**
  service type. One `greenmail/standalone` container publishing SMTP 3025 / IMAP 3143 / IMAPS 3993
  on loopback, with authentication disabled so any user/password logs in and the mailbox is created
  on first use. Mail is injected over SMTP and nothing is persisted, so `down` resets the fixture.
  No runtime change — a development fixture only.
- 3eb52e2: fix(scheduler): create `scheduler-logs/` before writing the Telegram offset. The offset is committed before any run is logged, so on a fresh `CARETAKER_HOME` it was the first write into that folder and failed with `ENOENT`, breaking every Telegram poll until some other scheduler write created the dir.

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

### Patch Changes

- ce0fa39: Drop the last GPL dependency: the TUI wordmark is now a static banner (generated
  once with figlet, MIT) instead of ink-big-text, whose transitive `cfonts` is
  GPL-3.0 — not shippable inside the FSL-licensed Electron installers, which bundle
  the CLI's production tree. Same look, one dependency fewer.

## 0.14.2

### Patch Changes

- 3133b75: fix(desktop): white screen on launch (0.14.1)

  The `-v/--version` flag read `package.json` unconditionally for every
  subcommand and let an unreadable file throw. The Electron desktop bundle
  ships `packages/cli/dist` only (no `package.json`), so the forked
  `caretaker-cli web` backend crashed at startup with ENOENT, the port never
  opened, and the BrowserWindow loaded nothing — a white screen.

  Guard the version read (fall back to a placeholder if unreadable) so a
  missing `package.json` can never take the process down, and add
  `packages/cli/package.json` to the desktop bundle so `-v` reports the real
  version there too.

## 0.14.1

### Patch Changes

- 0eae80b: feat(cli): add `-v` / `--version` flag

  `caretaker-cli --version` and `caretaker-cli -v` now print the CLI version (read from
  `package.json`) and exit cleanly, instead of erroring with "unknown option". The commander
  program never registered a version flag; it now does, with lowercase `-v` (overriding
  commander's default `-V`).

- d1f0381: fix(claude-code): merge the probed interactive-shell PATH into the `claude` spawn env

  The Claude Code runner spawned `claude` with the raw `process.env`, so when caretaker itself was launched from a non-interactive shell (no nvm/fnm/volta on PATH), the spawned `claude` — and any stdio MCP server it spawned in turn, e.g. `caretaker-cli mcp` — could not find `node`/`claude` and failed to connect. The runner now uses `mergeShellEnv(process.env)`, prepending the boot-time probed interactive-shell PATH and version-manager vars while leaving secrets untouched (so env-based auth like `ANTHROPIC_API_KEY`/`CLAUDE_CODE_*` survives). Degrades to `process.env` unchanged if the probe has not run.

## 0.14.0

### Minor Changes

- 40b303b: New `caretaker-cli config claude` subcommand: one-shot setup that registers caretaker's stdio MCP server (`caretaker-cli mcp`) in your Claude Code user-scope config, so an external Claude Code session can drive caretaker's task/project tools. It checks the `claude` CLI is installed, warns if `caretaker-cli` isn't on PATH, is idempotent (no-op if already configured), and delegates config-writing to `claude mcp add` to stay forward-compatible with Claude Code's config format.
- 776432c: New `caretaker-cli mcp` subcommand: a general-purpose MCP server over stdio that exposes caretaker's `mcp__task__*` task/project tools to external MCP clients (e.g. Claude Code), so they can inspect and steer autonomous tasks/projects symmetrically with in-harness agents — no running web server and no token. The server reuses the exact task-tool definitions and server-wrapping the per-task HTTP bridge uses (extracted into a shared `mcp/task_server.ts`), and its trust boundary is local process access to `CARETAKER_HOME`. The existing token-guarded, per-task `/api/mcp/task` bridge is unchanged.
- 401951d: claude-code agents: `--strict-mcp-config` is now **opt-in per agent** via a new `strictMcp` boolean (default off). Previously the per-run MCP config was always strict, which silently ignored the user's own `~/.claude` MCP servers. Now the default **merges** them with caretaker's, so anything set up for Claude Code (e.g. a `caretaker-cli mcp` stdio server for the `task_*` tools) is available in an in-caretaker chat too. The flag applies uniformly, autonomous task runs included. Turn **Strict MCP config** on in the agent form to restore the isolated (caretaker-only) toolset.

  Behavior change: existing claude-code agents with configured `mcpServers` go from strict to merge on upgrade — set `strictMcp: true` to keep the old behavior.

## 0.13.1

### Patch Changes

- f338b8e: Fix autonomous claude-code task runs failing with `option '--permission-mode'
argument 'manual' is invalid` on Claude Code CLIs older than v2.1.200. The
  planner, docker dev, and reviewer confinement paths passed
  `--permission-mode manual`, but `manual` is only a **v2.1.200+ alias for
  `default`** — older CLIs reject it outright, and even where accepted it resolves
  to `default`, which in headless `-p` mode aborts the run on the first off-allowlist
  prompt rather than denying it. These paths now use `--permission-mode dontAsk`,
  which is valid on every current CLI and auto-denies (without hanging or aborting)
  any tool call outside the explicit allowlist — the intended "confine to the
  allowlist, deny the rest, never wait for a human" behavior for unattended runs.
- f338b8e: Fix task Docker containers dying mid-bootstrap when the image defines its own
  `ENTRYPOINT`. The keep-alive is now passed as `--entrypoint sleep` (arg
  `infinity`) instead of as the container CMD: a CMD only overrides the image's
  CMD, so a product runtime image whose entrypoint boots services (apache,
  supervisord, sshd, …) and never `exec "$@"`s would swallow the `sleep infinity`,
  run its service stack — which fails to setuid to root under `--user` and exits
  non-zero — and let the container die, killing every in-flight `docker exec`
  (bootstrap, the agent) with it. Overriding the entrypoint makes PID 1 be
  `sleep infinity` regardless of the image, so caretaker can use any runtime image
  as an isolated `docker exec` shell target. Fixes bootstrap commands aborting
  with a truncated, error-less output (e.g. `composer install` cut off partway).
- d0b44eb: Move the pnpm dependency `overrides` (security version pins) from
  `package.json`'s `pnpm` field to `pnpm-workspace.yaml`. pnpm 10+ no longer reads
  settings from `package.json#pnpm` (it warned and ignored them); the pins now live
  in their supported home. Resolution is unchanged — the lockfile already carried
  the pins — this only silences the warning and future-proofs the config.

## 0.13.0

### Minor Changes

- 29c61bf: Introduce Docker environment isolation for autonomous tasks. Projects can configure a `dockerImage` (via API, config file, or settings UI) so **all** of a task's heartbeat cycles — development, planning, and the DONE-review — run inside a dedicated, isolated Docker container that bind-mounts the task's git worktree (and git metadata) at identical paths and executes as the host user. Native shell commands run in the container via `docker exec`; `claude-code` agents route their shell commands into the container via a PreToolUse settings hook, with file access confined to the working dir. `dockerImage` accepts a pullable image ref or, when it starts with `.`/`/`/`\`, a path to a Dockerfile that is built into a per-project image (`caretaker-project-<id>:latest`). In-container git is best-effort — if the image ships none, add it via a bootstrap command; commits are made host-side regardless. Requires Docker on the scheduler host.

## 0.12.2

### Patch Changes

- d078b90: fix(webview): settings edit forms no longer overflow their frame on short viewports

  Settings edit forms (Providers, Projects, Plugins, Scheduler) used to put all fields
  and the Save/Cancel actions directly inside `.glass-form` with no scroll wrapper, so
  when the fields exceeded the fixed `max-height: 85vh` cap they overflowed the form's
  border. The `85vh` cap was also a fixed viewport fraction rather than the real
  available height, which broke in the VSCode sidebar where the form sits below the
  header and tab bar.
  - `.glass-form` now fills its content slot (`flex: 1 1 auto; min-height: 0;
max-height: 100%`) instead of a fixed `85vh` cap, so it vertically adapts to the
    available height on any surface.
  - `.glass-form__body` gets `min-height: 0` + `flex: 1 1 0` (the standard flexbox
    scroll recipe) so `overflow-y: auto` actually engages.
  - The four flat-form tabs (Projects, Providers, Plugins, Scheduler) now wrap their
    fields in `.glass-form__body` and keep `.form-actions` as a sibling after it,
    matching the already-working Agents/MCP pattern: the field list scrolls inside the
    form, Cancel/Save stay pinned at the bottom.
  - Defensive `min-width: 0` on `.form-row > .form-group` and the Projects tri-state
    row's inner divs prevents horizontal overflow at narrow sidebar widths.

  No behaviour, data, or field changes — pure layout/markup fix.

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

### Patch Changes

- ebe9181: fix(tasks): bootstrap commands now resolve version-manager binaries (pnpm, npx, …)

  `runBootstrap` (the per-project `bootstrapCommands` that run once on a fresh task
  worktree) spawned each command with the raw `process.env`, which on Linux does not
  source `~/.bashrc`. That left `pnpm`/`node`/`nvm`/`fnm`/`volta` off `PATH` when
  installed via a version manager, so `pnpm install` failed with
  `/bin/sh: pnpm: not found` and blocked the task. Bootstrap (and the internal
  `git()` helper) now reuse the same probed interactive-shell environment the
  `bash` tool already uses (`commandEnv()`), so user-installed tooling is found.
  Secret env vars (`*_TOKEN`/`*_KEY`/`*_SECRET`/`OPENCODE_*`/`CLAUDE_*`) are
  scrubbed the same way as for the `bash` tool.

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

- 4cbc578: fix(tasks): Pause now aborts the in-flight autonomous run, not just the next tick

  Pausing (or blocking) a running autonomous task previously only kept the _next_
  heartbeat from claiming it — the current cycle kept running to the end of its
  turn budget, so an agent gone off the rails (e.g. a model looping on empty tool
  calls) appeared to ignore Pause. The heartbeat now registers an AbortController
  per running task (`runningTaskControllers` in `scheduler/locks.ts`) and threads
  its signal into the developer/planner run and the review pass; the
  `POST /api/tasks/:id/status` pause path calls `abortRunningTask`, so the loop
  stops between turns. Native runs previously got no abort signal at all (only
  claude-code did); this closes that gap for both.

- 8a27f64: feat(tasks): show the agent name and model on assistant bubbles in the task log

  Assistant messages in the task execution thread said only "assistant". They now
  carry the responsible agent's `name · model` — the developer agent for cycle
  output, the planner agent for the submitted plan — resolved with the same
  task → project → default fallback chain the runtime uses. Regular chat is
  unchanged (still "assistant").

## 0.11.2

### Patch Changes

- 8e81883: Reject unrecognized checklist item status values at the `task_update_checklist_item`/`task_update_checklist` tool boundary and the `/api/tasks/:id/checklist-item` endpoint, instead of silently persisting whatever string the agent sent. Fixes checklist items getting stuck unchecked when an agent sends a synonym like "completed" instead of the exact enum value "done".
- 14efee3: Fix aggressive auto-scroll in the chat and task message views. Following new content is now gated on a proper stick-to-bottom flag tracked from the scroll position: the view only follows when you are already at the bottom, detaches the instant you scroll up, and re-attaches when you scroll back down (sending your own message always re-pins). Scrolling now targets the message container directly instead of `scrollIntoView`, so it no longer jerks the surrounding task layout.

## 0.11.1

### Patch Changes

- Fix `ENOENT: assets/logo.ans` when running the CLI installed from npm. The published `files` list only shipped `dist/`, but the TUI reads `assets/logo.ans` (relative to the package root) at startup. Ship that asset in the package.

## 0.11.0

### Minor Changes

- aa6fc4e: Publish the CLI to npm as `@hyperwindmill/caretaker-cli`.

  The package is no longer `private`: `caretaker-types` and `webview-ui` (both type-only at runtime) move to `devDependencies`, the webview build output is copied into `dist/webview` at build time so `caretaker-cli web` serves standalone from the published package, and release CI publishes to npm via trusted publishing (OIDC) on tag.

### Patch Changes

- 8e0ce22: Security: remediate GitHub Dependabot alerts.
  - Add `pnpm.overrides` pinning patched versions of transitive deps (undici, form-data, tmp, lodash-es, markdown-it, linkify-it, qs, js-yaml, esbuild) and bump direct `hono` to `^4.12.25`; bump direct `esbuild` to `^0.28.1` in webview-ui and vscode-extension — clears the transitive/direct alerts, no code changes.
  - Replace `xlsx` (SheetJS) with `exceljs` for `.xlsx` reading in `read_document`/`read_attachment`. SheetJS had two unpatched HIGH advisories (ReDoS, prototype pollution) with no npm fix available. **Behavior change:** legacy binary `.xls` is no longer supported (exceljs reads `.xlsx`/`.csv` only); `.xls` now returns an "unsupported format" message suggesting conversion.
  - Wrap a `Buffer` in `Uint8Array` at the desktop tray-icon fallback write to satisfy the refreshed `@types/node` typing.

## 0.10.1

### Patch Changes

- 3cef808: fix(claude-code): drop empty thinking blocks. Opus (extended thinking off) emits an empty `thinking` block in the final assistant message; it was persisted and rendered as an empty "Thinking Process" box when a chat was reloaded (never live). Guard at parse time (`claude_code_stream`) plus render-side guards in the web and TUI reload paths so already-persisted empty blocks are hidden too.
- 50c9a6b: fix(tui): stop the shell-env probe from suspending the TUI on Linux. The boot-time interactive-shell probe (`bash -i -c env`, used to pick up NVM/volta PATH) ran in the same session as the process, so its job-control setup sent SIGTTIN/SIGTTOU to our process group and stopped the TUI right after the menu rendered (`[1]+ Stopped`). Spawning it `detached: true` (own session, no controlling terminal) disables bash's job control while still sourcing `.bashrc`.
- 50c9a6b: fix(tui): exit the process cleanly on ESC/Quit. `runCli` rendered the Ink app and returned without awaiting `waitUntilExit()`, so `useApp().exit()` (ESC or the Quit menu item) unmounted the UI but left the event loop alive on background boot handles (MCP pool, model-limits fetch, refresh-on-start) — the TUI looked frozen until Ctrl+C. Now `runCli` awaits `waitUntilExit()` and `process.exit(0)`s.
- Updated dependencies [3cef808]
  - webview-ui@0.10.1
  - caretaker-types@0.10.1

## 0.10.0

### Minor Changes

- 8f3112d: Claude Code as an optional runner: new provider type `claude-code` runs agents
  through `claude -p` (stream-json) on every surface — chat, headless, scheduler,
  and autonomous tasks (task tools exposed via a token-guarded HTTP MCP bridge).
  Agents on such providers use Claude Code's own tools and permission modes
  (new per-agent permission-mode setting; unattended runs force bypassPermissions).

### Patch Changes

- 7466cd2: Final-review fixes for the Claude Code runner: the task bridge URL now honors `--host` instead of hardcoding `127.0.0.1`; claude-code task heartbeat and review cycles are now bounded by a 15-minute wall-clock timeout (the Claude Code CLI has no `--max-turns`); a stale/GC'd `--resume` session id is retried once without `--resume` instead of wedging the session forever; and Windows spawn-error messages now hint at pointing the provider `command` at `claude.exe` instead of an npm `.cmd` shim.
- Updated dependencies [8f3112d]
  - caretaker-types@0.10.0
  - webview-ui@0.10.0

## 0.9.0

### Minor Changes

- d96430e: Planner SDD mode (opt-in): a new `sddEnabled` tri-state gate (task inherits from project, default off) lets the planner create and edit markdown files during the planning phase — write/edit/multiedit are wrapped with a `.md`-only path guard instead of stripped, while bash stays unavailable. Spec conventions (where/how) are left to the project's own AGENTS.md / agent prompt; the documents land on the task branch via the per-cycle WIP commit. Surfaced everywhere the other gates are: `task_create` (`sdd_enabled`), `task_get_state`, `PATCH /api/tasks/:id/flags`, task/project creation APIs, and the task/project settings UI.

### Patch Changes

- a032ea2: Task worktree auto-commits now use `chore(auto): <title>` instead of `wip: <title>` — `wip` is not a conventional-commits type, so commitlint-style hooks and wip-detecting tools warned on the machine-made commits.
- 537a413: Fix misleading planner/reviewer fallback labels: at task level an unset role falls back to the project-level role first (then the developer chain), so the empty option now reads "Project default" instead of "Same as developer"; tooltips spell out the actual chain. Project-level selects read "Same as assigned agent" (accurate there — a project role has no higher default). Also fixes the project "Planning Phase" select claiming the default is Off — the unset default is On.
- Updated dependencies [a032ea2]
- Updated dependencies [d96430e]
- Updated dependencies [537a413]
  - caretaker-types@0.9.0
  - webview-ui@0.9.0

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

- Updated dependencies [308a369]
- Updated dependencies [defe86c]
- Updated dependencies [28bce1c]
  - caretaker-types@0.8.0
  - webview-ui@0.8.0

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

### Patch Changes

- Updated dependencies [f9a2f4e]
- Updated dependencies [5e6498d]
  - webview-ui@0.7.0
  - caretaker-types@0.7.0

## 0.6.2

### Patch Changes

- 40aca7b: Fix PDF parsing crash in the VSCode extension host: unpdf's bundled pdfjs assigns `globalThis.navigator` at import time, which throws ("Cannot set property navigator ... only a getter") on hosts exposing navigator as a getter-only nullish property. `read_document`/`read_attachment` now redefine it as a writable data property before loading unpdf. Also replace the PDF fallback: pandoc cannot read PDFs (write-only), so the fallback now uses pdftotext (poppler) when installed.
  - webview-ui@0.6.2
  - caretaker-types@0.6.2

## 0.6.1

### Patch Changes

- 2714e9c: Add pandoc fallback for PDF parsing: `read_document` and `read_attachment` try the native unpdf parser first, and if it throws, fall back to pandoc when installed on the system. If pandoc also fails, a combined error (unpdf + pandoc) is surfaced; if pandoc is not installed, the original unpdf error propagates. Defensive hardening — extraction failures now always have a recovery path or a clear error.
  - webview-ui@0.6.1
  - caretaker-types@0.6.1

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

- ada15d2: Task chat now reuses the normal chat renderer (MessageList): markdown, thinking, and tool blocks render consistently with the interactive chat instead of raw plain text.
- Updated dependencies [95dd100]
- Updated dependencies [61a0d81]
- Updated dependencies [ada15d2]
- Updated dependencies [04c6f3e]
  - webview-ui@0.6.0
  - caretaker-types@0.6.0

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

- 06cc49e: Autonomous task WIP commits now use `--no-verify` and supply a fallback git identity only when the target repo has none configured. Previously a repo with a failing pre-commit hook (husky/lint-staged) or no configured `user.name`/`user.email` would make every WIP commit throw — silently stalling progress each heartbeat and, worse, leaving the worktree undeletable at DONE (and via the manual discard button), since worktree removal runs only after a successful commit.
- Updated dependencies [97d36f8]
- Updated dependencies [699a67d]
- Updated dependencies [fb5020f]
- Updated dependencies [0704fc5]
  - webview-ui@0.5.0
  - caretaker-types@0.5.0

## 0.4.2

### Patch Changes

- 2656cfc: Heal Windows installs whose encryption key predates the owner-only ACL: the
  ACL is now re-applied once per process when an existing key is loaded, so
  keys created before the previous release get locked down on next launch
  without regenerating the key (which would orphan all existing ciphertext).
  - webview-ui@0.4.2
  - caretaker-types@0.4.2

## 0.4.1

### Patch Changes

- 0d70758: Protect the on-disk encryption key on Windows with an explicit owner-only ACL
  (`icacls`). `chmod 0600` only toggles the read-only bit on Windows and leaves
  the key readable via inherited ACLs, so the key is now locked to the current
  user at creation time — the Windows equivalent of the POSIX 0600 already
  applied elsewhere.
  - webview-ui@0.4.1
  - caretaker-types@0.4.1

## 0.4.0

### Minor Changes

- 0eac4c4: Add OAuth authentication for http MCP servers. An explicit per-server
  "Authenticate" action runs the SDK OAuth flow (Dynamic Client Registration +
  PKCE) via an ephemeral loopback callback, and tokens are stored AES-256-GCM
  encrypted in `mcp.json`. Passive connects use the saved tokens and refresh them
  automatically; unattended runs never open a browser.

  Re-authenticating on a fresh loopback port discards the stale DCR registration
  together with its orphaned tokens, so the browser flow runs cleanly instead of
  failing a refresh against a re-registered client.

### Patch Changes

- Updated dependencies [0eac4c4]
  - caretaker-types@0.4.0
  - webview-ui@0.4.0

## 0.3.6

### Patch Changes

- 08126cf: Fix: model "thinking"/reasoning blocks now appear live during streaming, not only after reloading a past conversation. The harness loop already emitted `onThinking` and persisted the parts, but the surfaces (web server, VSCode sidebar) never forwarded the event and the bridge contract had no `thinking` message, so live turns silently dropped it. Added a `thinking` event to the `HostToView` contract and wired it through both surfaces and the webview reducer.
- Updated dependencies [219ade5]
- Updated dependencies [59d3703]
- Updated dependencies [08126cf]
- Updated dependencies [cf07a9d]
  - webview-ui@0.3.6
  - caretaker-types@0.3.6

## 0.3.5

### Patch Changes

- f9d9e93: ci: stop adding `[skip ci]` to changesets version commits (`skipCI: "add"` in `.changeset/config.json`). The marker on RELEASING commits prevented tag-push-triggered workflows (the release pipeline) from ever running when the tag pointed at the version commit; it now remains only on `changeset add` commits.
  - webview-ui@0.3.5
  - caretaker-types@0.3.5

## 0.3.4

### Patch Changes

- 0cd08e4: ci: add a GitHub Actions release workflow (`.github/workflows/release.yml`), triggered on `v*` tag push or manual dispatch, that builds the Electron desktop app for Linux (`deb-package` artifact, `electron-builder --linux deb`) and Windows (`windows-installer` artifact, `electron-builder --win nsis`) and the VSCode extension (`vsix-package` artifact, `pnpm -F caretaker-vscode package`). A final `publish-release` job, gated on all three succeeding, downloads the artifacts and uses `softprops/action-gh-release` to create a **draft** GitHub Release for the pushed tag with the deb, exe, and vsix attached, with release notes assembled from the per-package Changesets CHANGELOG sections for that version (dependency-bump-only sections skipped). electron-builder runs with `--publish never` (its implicit publish-on-tag would otherwise fail without a GH_TOKEN), and the release job is skipped on non-tag manual dispatches. No runtime behavior changes.
  - webview-ui@0.3.4
  - caretaker-types@0.3.4

## 0.3.3

### Patch Changes

- 254936d: chore: prepare the repository for public release

  Add package metadata for a public repo: `license` (FSL-1.1-MIT via `SEE LICENSE IN LICENSE`), `author`, `repository`, `homepage`, `bugs`, and `keywords` across the workspace packages, and broaden the root description to cover all surfaces. No runtime behavior changes.
  - webview-ui@0.3.3
  - caretaker-types@0.3.3

## 0.3.2

### Patch Changes

- e30955c: fix(plugins): materialize tracked symlinks as plain files during git checkout on Windows

  Plugin "sync now" failed on Windows for any source repo that tracks a symlink
  (e.g. `CLAUDE.md -> AGENTS.md`): isomorphic-git's checkout calls `fs.symlink`,
  which throws `EPERM` without the `SeCreateSymbolicLinkPrivilege` (admin /
  Developer Mode). The git fetcher now wraps the `fs` handed to isomorphic-git so
  `symlink` falls back to writing a plain file containing the link target on
  `EPERM`/`EACCES` — mirroring git's own `core.symlinks=false` behavior (the
  Windows default). Real symlinks are still used everywhere the OS permits them.
  - webview-ui@0.3.2
  - caretaker-types@0.3.2

## 0.3.1

### Patch Changes

- Harden the Windows git-plugin reclone fallback and the extension packaging. The reclone's cache removal now uses Node's built-in retry (maxRetries/retryDelay) to ride out transient Windows file locks (Defender/indexer/host handles), matching the store's atomic-write retry policy. The VSCode extension gains a `vscode:prepublish` script so `vsce package` always rebuilds first and can never ship a stale `dist/` bundle.
  - webview-ui@0.3.1
  - caretaker-types@0.3.1

## 0.3.0

### Minor Changes

- a48123e: Implement user prompt attachments (images and documents) with drag-and-drop, paste, and upload support in webview-ui, extension preservation on disk, and the new native `read_attachment` tool.
- f0273f4: Add native `read_document` tool to parse PDF, Word, and Excel files with pandoc fallback for unsupported formats. Add native `read_image` tool along with support for pointer-based tool attachments mapped directly to base64 user messages in LLM turns.

### Patch Changes

- 805e0ac: Fix git plugin refresh failing on Windows with a spurious "local changes" error. isomorphic-git's in-place fetch+checkout reports the working tree as dirty on Windows (filemode/stat mismatch or locked files) and throws even with `force: true`, where Linux succeeds. The updater now falls back to a fresh shallow reclone when the in-place update throws, self-healing the cache on any platform.
  - webview-ui@0.3.0
  - caretaker-types@0.3.0

## 0.2.5

### Patch Changes

- 7c65a7f: fix: refresh agent config live when edited from another surface
  - Web GUI (`caretaker-cli web`): `loadAgentsAndSend()` now updates `currentAgent` in-place when the file watcher detects changes to `agents.json`, instead of only refreshing the agent list. This means workingDir, allowedTools, plugins, and mcpServers changes are picked up immediately without restarting the server.
  - VSCode sidebar: same fix applied to `loadAgentsAndSend()` in `sidebar.ts`.
  - TUI: added a file watcher in `tui/agents.tsx` that refreshes the agent list and selected agent when `agents.json` changes, so edits from the web GUI or VSCode are visible immediately.

  fix: bash tool probes interactive shell environment on Linux

  On Linux, `.bashrc` typically exits early for non-interactive shells due to guards like `[ -z "$PS1" ] && return`. This means NVM, volta, fnm, and other version managers are NOT available even when spawning with `bash -l -c`.

  New module `harness/tools/builtin/shell-env.ts` (ported from caretaker-agents-platform):
  - At startup, probes the environment once using `bash -i -c 'env'` which DOES source `.bashrc`
  - Extracts relevant variables: `PATH`, `NVM_DIR`, `NVM_BIN`, `VOLTA_HOME`, `FNM_DIR`, `GOPATH`, `CARGO_HOME`, `PYENV_ROOT`, etc.
  - Caches the result and merges it into every bash subprocess environment
  - On Windows and macOS, returns early (those platforms handle login shells correctly)

  This ensures `pnpm`, `node`, and other version-managed tools are available in bash commands without requiring interactive shell spawning for every command.
  - webview-ui@0.2.5
  - caretaker-types@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [287021a]
  - webview-ui@0.2.4
  - caretaker-types@0.2.4

## 0.2.3

### Patch Changes

- 7f7b33e: Fix Hono web server to respect and apply the agent-specific working directory in chat sessions instead of falling back blindly to the server's launch folder.
- 1a3ecbd: Integrate visual filesystem directory picking (FolderPicker component on frontend, /api/fs/ls Hono route on backend) for intuitive project and local plugin path selection.
- Updated dependencies [1a3ecbd]
  - webview-ui@0.2.3
  - caretaker-types@0.2.3

## 0.2.2

### Patch Changes

- 77d3d8a: Extracted shared static types into caretaker-types leaf package to resolve the cyclic workspace dependency between caretaker-cli and webview-ui.
- Updated dependencies [77d3d8a]
  - caretaker-types@0.2.2
  - webview-ui@0.2.2

## 0.2.1

### Patch Changes

- 254fba9: Extracted shared static types into caretaker-types leaf package to resolve the cyclic workspace dependency between caretaker-cli and webview-ui.
- 2da7533: Established automated cross-package versioning and changelog tracking across the monorepo using Changesets.
- Updated dependencies [254fba9]
  - caretaker-types@0.2.1
  - webview-ui@0.2.1
