# caretaker-vscode

## 0.69.0

### Patch Changes

- Updated dependencies [9ac73ce]
- Updated dependencies [8d14aee]
- Updated dependencies [56a1036]
- Updated dependencies [28673a2]
- Updated dependencies [f2de471]
- Updated dependencies [9cf2de9]
- Updated dependencies [0db1bbb]
  - @hyperwindmill/caretaker-cli@0.69.0
  - webview-ui@0.69.0

## 0.68.0

### Patch Changes

- Updated dependencies [7424463]
- Updated dependencies [3d57e4b]
  - @hyperwindmill/caretaker-cli@0.68.0
  - webview-ui@0.68.0

## 0.67.0

### Patch Changes

- Updated dependencies [02031ce]
  - @hyperwindmill/caretaker-cli@0.67.0
  - webview-ui@0.67.0

## 0.66.1

### Patch Changes

- Updated dependencies [8963c96]
  - @hyperwindmill/caretaker-cli@0.66.1
  - webview-ui@0.66.1

## 0.66.0

### Patch Changes

- Updated dependencies [6b566bd]
- Updated dependencies [3809a45]
- Updated dependencies [30cfc1d]
- Updated dependencies [82f09b3]
  - webview-ui@0.66.0
  - @hyperwindmill/caretaker-cli@0.66.0

## 0.65.1

### Patch Changes

- Updated dependencies [7dbc906]
  - @hyperwindmill/caretaker-cli@0.65.1
  - webview-ui@0.65.1

## 0.65.0

### Patch Changes

- Updated dependencies [55c2642]
  - @hyperwindmill/caretaker-cli@0.65.0
  - webview-ui@0.65.0

## 0.64.0

### Minor Changes

- 4bc10f9: Long conversations are compacted for the model. When one reaches the threshold (40% of the model's context window by default), caretaker leaves out the results of old tool calls or, when that is not enough, puts a note written by the model and your own messages in place of the older part, and the agent goes on. You keep the whole conversation. The threshold is a percentage of the window or a number of tokens, in Settings → General, and each agent can have its own, which editing the agent in the terminal leaves as it is. It is shown next to the context percentage, which also says when a percentage cannot work because the window of the model is not known. In the web and desktop chat you can compact at any time from the context bar or with `/compact`. It works for chats, Telegram, services and autonomous tasks; external agents keep doing it by themselves.
- 1333a00: The context percentage of a chat is right in more cases. Reasoning tokens are no longer counted twice. External agents (ACP) show what they report of their own context instead of the sum of a turn's requests, and nothing when they report nothing. The size of the window is asked of the server that runs the model (Anthropic, OpenRouter, Ollama with the size it actually loaded, vLLM and others), then looked up on models.dev for that provider. The bar also moves while the agent works, and `get_agent_context` gives the percentage of the context, not of the whole run.
- 1f00709: After a conversation is compacted, the agent can search and read the original with a new tool, `read_conversation`, when the note lacks a detail. `/compact` now works in the terminal, in VSCode (with **Compact now** too) and in editors that use `caretaker acp`, which draw the compaction where they know how. The terminal's context line says at which point the conversation is compacted, or why it is not.
- ba8024a: A model that goes round in circles is stopped. When it keeps writing the same text, the same reasoning or the same piece of a command, or makes the same call 20 times in a row with the same result, caretaker ends the turn, closes the connection to the provider and says why. The repeated part is not kept in the conversation. In a task it counts as a cycle without progress. It works with the models reached through an API (Ollama, OpenAI, Anthropic and the others), not with Claude Code and ACP agents.

### Patch Changes

- 5ee8997: A model that repeats a few words over and over is stopped after about 1000 characters instead of 8000.
- Updated dependencies [4bc10f9]
- Updated dependencies [6ec76e0]
- Updated dependencies [c32762b]
- Updated dependencies [4c21a72]
- Updated dependencies [1333a00]
- Updated dependencies [56da0f1]
- Updated dependencies [3c3b55d]
- Updated dependencies [bc5a249]
- Updated dependencies [3641a35]
- Updated dependencies [1f00709]
- Updated dependencies [ba8024a]
- Updated dependencies [5ee8997]
- Updated dependencies [9cfb65b]
- Updated dependencies [8bd7a21]
  - @hyperwindmill/caretaker-cli@0.64.0
  - webview-ui@0.64.0

## 0.63.0

### Patch Changes

- c55a4a4: The web and desktop apps have a light theme. Settings → General chooses between light, dark and automatic, which follows your system and is the default. Canvases and plugin pages follow it too, and the logo there is the round one; messages stand out in white on a light grey background. In VSCode, light editor themes are easier to read.
- Updated dependencies [c206b06]
- Updated dependencies [c55a4a4]
- Updated dependencies [f9bc034]
  - @hyperwindmill/caretaker-cli@0.63.0
  - webview-ui@0.63.0

## 0.62.0

### Patch Changes

- 6cfcb4e: The open list of every menu is readable: "Work here / Coordinate tasks" in the title bar showed white text on white.
- Updated dependencies [52d1532]
- Updated dependencies [136531a]
- Updated dependencies [f89a125]
- Updated dependencies [d25575f]
- Updated dependencies [9a7e791]
- Updated dependencies [d26a404]
- Updated dependencies [f5e76b1]
- Updated dependencies [799a748]
- Updated dependencies [e6288c8]
- Updated dependencies [0cfb2c3]
- Updated dependencies [868d927]
- Updated dependencies [fa86c51]
- Updated dependencies [aa55e20]
- Updated dependencies [6cfcb4e]
- Updated dependencies [f74c5d5]
  - @hyperwindmill/caretaker-cli@0.62.0
  - webview-ui@0.62.0

## 0.61.0

### Minor Changes

- 8599497: The model of ACP agents: the agent form lists the models the agent offers, the chosen one is now really used in chats, tasks and services (before, the field was only a label), and an empty field keeps the agent's own. Above each answer the chat shows the agent's name and the model that wrote it, for every provider.
- ea13900: Reasoning level in the web and desktop chat for the API providers too: Anthropic, OpenAI, Grok, Gemini, OpenRouter and Ollama, with the levels of the model in use, and for Claude Code. A model that can only switch its reasoning has On and Off. If a provider refuses a level, the answer comes without it.
- 37ed6ff: Reasoning level in the web and desktop chat, for ACP agents that offer it: a menu under the message box lists the levels of the model in use, the choice counts from the next message and is saved with the conversation. A level the model does not have is not sent, and the chat says so. Automatic, the default, leaves the agent as it is.
- ce65dd9: An agent can have a default reasoning level, chosen in its settings among those of its model (press Fetch). It counts in new chats and wherever nobody chooses: autonomous tasks, services, Telegram, `caretaker run`, sub-agents and the supervisor's own agent.
- 3759d8e: The reasoning level can be chosen in editors too: in Zed, and in any other editor that uses caretaker through `caretaker acp`, as an option of the conversation; in the VSCode sidebar with the same menu as the web chat.

### Patch Changes

- Updated dependencies [8599497]
- Updated dependencies [dd6108a]
- Updated dependencies [ea13900]
- Updated dependencies [37ed6ff]
- Updated dependencies [ce65dd9]
- Updated dependencies [3759d8e]
- Updated dependencies [7e92278]
  - @hyperwindmill/caretaker-cli@0.61.0
  - webview-ui@0.61.0

## 0.60.0

### Patch Changes

- e7049a7: In the web and desktop app, conversations are now organised by the folder they work in, no longer by agent. The sidebar lists those of all agents, grouped by project or folder with the last used on top and by date inside; a menu shows one agent's only. A new conversation starts anywhere: choose its folder and its agent above the message box. A plain folder can be registered as a project from the sidebar.
  Every conversation keeps its own folder, on every surface: giving an agent another folder no longer moves its past conversations, and memories are filed under the project the conversation worked in. The `/` menu of an ACP agent remembers its commands per folder.
- Updated dependencies [2b968a7]
- Updated dependencies [2258215]
- Updated dependencies [e976369]
- Updated dependencies [85ba16c]
- Updated dependencies [b8bfbb2]
- Updated dependencies [3d5858b]
- Updated dependencies [e7049a7]
- Updated dependencies [b404c9d]
- Updated dependencies [d8b787e]
  - @hyperwindmill/caretaker-cli@0.60.0
  - webview-ui@0.60.0

## 0.59.1

### Patch Changes

- Updated dependencies [9c5a674]
  - @hyperwindmill/caretaker-cli@0.59.1
  - webview-ui@0.59.1

## 0.59.0

### Minor Changes

- f347b22: New provider type, **Anthropic API (Claude)**: Claude models with your own API key, and other servers that speak the Anthropic Messages API, with caretaker's own tools, prompt caching and thinking. The endpoint of a provider can now end in `/v1`, as the form's own example did: it used to give a wrong address.
- 5209807: New provider type, **Gemini (Google)**, through Google's OpenAI-compatible endpoint: caretaker gives back the signatures Gemini 3 asks for with its tool calls, and tells its parallel calls apart. It has not been tried with a real key yet.
- 7bda076: New provider types, **OpenAI** and **Grok (xAI)**, through the Responses API: OpenAI's newest models accept tools only there. They come with reasoning summaries, prompt caching and images, and nothing is stored on the provider's side. Other OpenAI-compatible endpoints stay as they are. Grok has not been tried with a real key yet.
- 2de4350: New provider type, **OpenRouter**, with its address filled in. Models get their reasoning back after each tool call, Claude models use prompt caching, and a failure in the middle of an answer is reported instead of passing for an empty one. It has not been tried with a real key yet.
- 883c8e4: A tool call is shown while the model is still writing it, with its size and its last lines, in the web app, the desktop app and VSCode. A very long command used to leave the chat looking frozen until it was complete. Stop, pressed while the model writes, no longer ends in an error message. The card for a request too long for the supervisor says how long it is.

### Patch Changes

- f6c49a5: Tool confirmations: a tool set to "Ask" on a sub-agent now asks even when the main agent does not have it on "Ask" (before, it ran without a word), and so does every permission request of an ACP sub-agent. The confirmation card shows the whole arguments of the call instead of their first 400 characters.
- Updated dependencies [f347b22]
- Updated dependencies [64e83ec]
- Updated dependencies [1421166]
- Updated dependencies [5209807]
- Updated dependencies [7bda076]
- Updated dependencies [2de4350]
- Updated dependencies [f6c49a5]
- Updated dependencies [8730259]
- Updated dependencies [4df0553]
- Updated dependencies [bfa0690]
- Updated dependencies [9447275]
- Updated dependencies [c890dbf]
- Updated dependencies [b79a63d]
- Updated dependencies [883c8e4]
  - @hyperwindmill/caretaker-cli@0.59.0
  - webview-ui@0.59.0

## 0.58.0

### Patch Changes

- Updated dependencies [a71f9ed]
  - @hyperwindmill/caretaker-cli@0.58.0
  - webview-ui@0.58.0

## 0.57.0

### Patch Changes

- Updated dependencies [16c1f59]
  - @hyperwindmill/caretaker-cli@0.57.0
  - webview-ui@0.57.0

## 0.56.0

### Patch Changes

- Updated dependencies [abdd548]
- Updated dependencies [9592be2]
  - @hyperwindmill/caretaker-cli@0.56.0
  - webview-ui@0.56.0

## 0.55.0

### Patch Changes

- Updated dependencies [de928ce]
- Updated dependencies [618a6e2]
  - @hyperwindmill/caretaker-cli@0.55.0
  - webview-ui@0.55.0

## 0.54.0

### Minor Changes

- 515c4c5: Caretaker speaks Italian as well as English, in the web interface, the desktop app and the VSCode sidebar. The language is picked in Settings → General and applies at once; left on Automatic, it is that of the browser or of VSCode. The tray menu and what the Telegram bot itself says follow the chosen language too. Prompts, what agents write, logs, the terminal interface and the API stay in English.
  
  Errors and the notes caretaker writes in a task keep their English text and now carry an optional `code` and `params`, so that a client can show them in another language. Plugin pages know the language through `useLanguage()`.
  
  The navigation column on the left is a little wider, to fit the longer names.
  
  The agent behind a Telegram bot now reads an English line, no longer an Italian one, when a message has images and no text.

### Patch Changes

- Updated dependencies [515c4c5]
- Updated dependencies [82660d0]
- Updated dependencies [d07d735]
  - webview-ui@0.54.0
  - @hyperwindmill/caretaker-cli@0.54.0

## 0.53.0

### Patch Changes

- Updated dependencies [afb8d76]
- Updated dependencies [26850a5]
- Updated dependencies [50b06c1]
  - @hyperwindmill/caretaker-cli@0.53.0
  - webview-ui@0.53.0

## 0.52.0

### Minor Changes

- 3992dcf: Conversations are now a centred column of at most 720 pixels, in chats, task threads and run logs. The background keeps the full width, so on a wide window a plugin's companion stands beside the messages instead of behind them.
- 00faa28: You can keep writing while the agent works. Messages wait in a queue above the message box, where each can be removed until it is sent, and go out together at the agent's next step (as soon as the turn ends with Claude Code `-p` and with ACP agents that do not accept messages mid-turn). Stop puts the ones not sent back in the message box. In the web and desktop apps, the VSCode sidebar and the TUI.

### Patch Changes

- Updated dependencies [3992dcf]
- Updated dependencies [00faa28]
- Updated dependencies [bce1f9a]
  - @hyperwindmill/caretaker-cli@0.52.0
  - webview-ui@0.52.0

## 0.51.0

### Minor Changes

- 281a5b0: Typing `/` in the chat opens a menu with the commands and skills of the agent's active plugins, in the web GUI, the desktop app, the VSCode sidebar and the TUI. Skills can now be launched by hand: `/skill-name request` loads the skill at once instead of leaving the choice to the model. Slash commands, which only the TUI expanded, now work on every chat surface. The conversation keeps what you typed.
  
  For an ACP agent the menu lists the commands the agent itself advertises, with their argument hints; a new chat offers the last list that agent sent. Its commands now also work in the first message of a chat, or when caretaker has memories to add: they are sent on their own, because the agent only recognizes a command at the start of the prompt.

### Patch Changes

- dfd0b4f: Security updates of third-party packages, among them `hono`, `@hono/node-server`, `ws`, `mailparser` and `cross-spawn`. No change in behaviour.
- Updated dependencies [2b1970f]
- Updated dependencies [dfd0b4f]
- Updated dependencies [281a5b0]
  - @hyperwindmill/caretaker-cli@0.51.0
  - webview-ui@0.51.0

## 0.50.0

### Patch Changes

- Updated dependencies [9fc09c3]
- Updated dependencies [ca44b22]
- Updated dependencies [d13d866]
  - @hyperwindmill/caretaker-cli@0.50.0
  - webview-ui@0.50.0

## 0.49.2

### Patch Changes

- Updated dependencies [f8a920b]
  - @hyperwindmill/caretaker-cli@0.49.2
  - webview-ui@0.49.2

## 0.49.1

### Patch Changes

- Updated dependencies [8e240fb]
  - @hyperwindmill/caretaker-cli@0.49.1
  - webview-ui@0.49.1

## 0.48.0

### Patch Changes

- Updated dependencies [edb5759]
- Updated dependencies [2d9cba1]
  - @hyperwindmill/caretaker-cli@0.48.0
  - webview-ui@0.48.0

## 0.47.0

### Patch Changes

- Updated dependencies [1d465e1]
  - @hyperwindmill/caretaker-cli@0.47.0
  - webview-ui@0.47.0

## 0.46.0

### Patch Changes

- Updated dependencies [7c78662]
- Updated dependencies [7c78662]
  - @hyperwindmill/caretaker-cli@0.46.0
  - webview-ui@0.46.0

## 0.45.0

### Patch Changes

- Updated dependencies [db5d914]
- Updated dependencies [fe9ed39]
  - @hyperwindmill/caretaker-cli@0.45.0
  - webview-ui@0.45.0

## 0.44.0

### Patch Changes

- Updated dependencies [fabfac7]
  - @hyperwindmill/caretaker-cli@0.44.0
  - webview-ui@0.44.0

## 0.43.0

### Patch Changes

- Updated dependencies [b1244fe]
- Updated dependencies [3daa38a]
- Updated dependencies [ff15561]
- Updated dependencies [cabe544]
  - @hyperwindmill/caretaker-cli@0.43.0
  - webview-ui@0.43.0

## 0.42.0

### Patch Changes

- Updated dependencies [2eb1185]
- Updated dependencies [45ca2e3]
  - webview-ui@0.42.0
  - @hyperwindmill/caretaker-cli@0.42.0

## 0.41.0

### Minor Changes

- 7e87323: Projects: share team settings through `.caretaker/project.json` in the repository. Registering a project imports bootstrap/teardown commands, Docker image, run budget and phase gates from the file; an opt-in "Keep in sync" checkbox writes them back on save, and the edit form offers Reimport when the file has changed. A new Import button fills Repository URL from the directory's `origin` (SSH converted to HTTPS, credentials stripped).

### Patch Changes

- Updated dependencies [7e87323]
  - @hyperwindmill/caretaker-cli@0.41.0
  - webview-ui@0.41.0

## 0.40.0

### Patch Changes

- Updated dependencies [ee66dc9]
- Updated dependencies [66abdb5]
- Updated dependencies [7b1cfe0]
- Updated dependencies [d7fda18]
  - @hyperwindmill/caretaker-cli@0.40.0
  - webview-ui@0.40.0

## 0.39.1

### Patch Changes

- Updated dependencies [0593ec3]
  - @hyperwindmill/caretaker-cli@0.39.1
  - webview-ui@0.39.1

## 0.39.0

### Patch Changes

- Updated dependencies [ff077ed]
  - webview-ui@0.39.0
  - @hyperwindmill/caretaker-cli@0.39.0

## 0.38.3

### Patch Changes

- Updated dependencies [e955066]
- Updated dependencies [3f495e1]
- Updated dependencies [271710b]
- Updated dependencies [f527487]
- Updated dependencies [bdacd62]
- Updated dependencies [03f8959]
- Updated dependencies [b1526c9]
  - @hyperwindmill/caretaker-cli@0.38.3
  - webview-ui@0.38.3

## 0.38.2

### Patch Changes

- Updated dependencies [284b053]
  - @hyperwindmill/caretaker-cli@0.38.2
  - webview-ui@0.38.2

## 0.38.1

### Patch Changes

- @hyperwindmill/caretaker-cli@0.38.1
  - webview-ui@0.38.1

## 0.38.0

### Patch Changes

- Updated dependencies [cb552ac]
- Updated dependencies [1c4c00d]
- Updated dependencies [be1b415]
  - @hyperwindmill/caretaker-cli@0.38.0
  - webview-ui@0.38.0

## 0.37.0

### Patch Changes

- Updated dependencies [98a8ce2]
  - @hyperwindmill/caretaker-cli@0.37.0
  - webview-ui@0.37.0

## 0.36.0

### Patch Changes

- Updated dependencies [5935bb1]
  - @hyperwindmill/caretaker-cli@0.36.0
  - webview-ui@0.36.0

## 0.35.0

### Patch Changes

- Updated dependencies [3e51af2]
- Updated dependencies [abe29ca]
- Updated dependencies [a95dc65]
- Updated dependencies [71a025b]
  - @hyperwindmill/caretaker-cli@0.35.0
  - webview-ui@0.35.0

## 0.34.0

### Patch Changes

- Updated dependencies [c22e51c]
- Updated dependencies [6518041]
- Updated dependencies [04388af]
- Updated dependencies [78a19c0]
- Updated dependencies [90c9c00]
  - @hyperwindmill/caretaker-cli@0.34.0
  - webview-ui@0.34.0

## 0.33.0

### Patch Changes

- Updated dependencies [ca56fa5]
- Updated dependencies [ad71e39]
  - @hyperwindmill/caretaker-cli@0.33.0
  - webview-ui@0.33.0

## 0.32.0

### Patch Changes

- Updated dependencies [9a81397]
  - @hyperwindmill/caretaker-cli@0.32.0
  - webview-ui@0.32.0

## 0.31.0

### Patch Changes

- Updated dependencies [619924c]
- Updated dependencies [3cfdcb9]
- Updated dependencies [23ad367]
  - @hyperwindmill/caretaker-cli@0.31.0
  - webview-ui@0.31.0

## 0.30.0

### Patch Changes

- Updated dependencies [4302232]
- Updated dependencies [fb1a6af]
  - @hyperwindmill/caretaker-cli@0.30.0
  - webview-ui@0.30.0

## 0.29.0

### Patch Changes

- Updated dependencies [f5a6e76]
  - @hyperwindmill/caretaker-cli@0.29.0
  - webview-ui@0.29.0

## 0.28.0

### Patch Changes

- Updated dependencies [18ca193]
- Updated dependencies [c9b7844]
- Updated dependencies [abebe49]
- Updated dependencies [f35baba]
- Updated dependencies [618f325]
- Updated dependencies [e374f22]
- Updated dependencies [0a6ad19]
- Updated dependencies [e4d8a98]
- Updated dependencies [72edc90]
- Updated dependencies [82c975b]
- Updated dependencies [085864e]
- Updated dependencies [160aa5e]
- Updated dependencies [f8b19e9]
  - @hyperwindmill/caretaker-cli@0.28.0
  - webview-ui@0.28.0

## 0.27.0

### Patch Changes

- 0981c22: Changing an agent's provider while its chat was open in the web GUI, the desktop app or the VSCode sidebar no longer runs the new model against the old provider. The selected agent's provider is now re-resolved whenever the config changes on disk. An already-open conversation also picks up the new agent, provider and tool settings on its next turn instead of keeping the old ones until another session is selected; a turn already running finishes on the settings it started with.
- Updated dependencies [0981c22]
- Updated dependencies [73db5fd]
- Updated dependencies [963c399]
- Updated dependencies [be282d4]
  - @hyperwindmill/caretaker-cli@0.27.0
  - webview-ui@0.27.0

## 0.26.1

### Patch Changes

- Updated dependencies [b6503bb]
  - @hyperwindmill/caretaker-cli@0.26.1
  - webview-ui@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies [acac694]
- Updated dependencies [a4321bd]
- Updated dependencies [134d201]
  - @hyperwindmill/caretaker-cli@0.26.0
  - webview-ui@0.26.0

## 0.25.1

### Patch Changes

- 14a6151: ACP presets follow-ups found with a real Antigravity install:
  - Binary presets keep the registry's `args`/`env` in both provider forms (Antigravity on Linux needs `--uid=`, without it the server aborts at boot); only the command waits for Install or a pasted path.
  - A child that fails the ACP handshake now surfaces its stderr tail in the runner error instead of a bare "connection closed".
  - `auth_required` at session start: interactive chats run the agent's first advertised login method (browser OAuth for Antigravity) and retry; scheduled/autonomous runs fail with a readable hint to log in via one interactive chat first.

- Updated dependencies [14a6151]
  - @hyperwindmill/caretaker-cli@0.25.1
  - webview-ui@0.25.1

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
- Updated dependencies [b2f4274]
- Updated dependencies [4009239]
- Updated dependencies [07f7272]
- Updated dependencies [b7d5a26]
- Updated dependencies [29ed86f]
- Updated dependencies [8c5e18f]
- Updated dependencies [eb2e796]
  - @hyperwindmill/caretaker-cli@0.25.0
  - webview-ui@0.25.0

## 0.24.0

### Patch Changes

- Updated dependencies [063128b]
- Updated dependencies [f3dd9a0]
- Updated dependencies [effbf5b]
- Updated dependencies [3039f50]
- Updated dependencies [356a4da]
- Updated dependencies [88a879c]
  - @hyperwindmill/caretaker-cli@0.24.0
  - webview-ui@0.24.0

## 0.23.0

### Minor Changes

- e7b3202: Project ids are now user-chosen slugs and task ids are `<projectSlug>-<seq>` composites; ids are never reused after deletion. Existing numeric ids migrate automatically and byte-compatibly on first use (worktrees, containers, and managed clones keep their names). `ProjectConfig.id` and `Task.id`/`Task.projectId` are now strings; `Task.seq` and `ProjectConfig.nextTaskSeq` are new fields.

### Patch Changes

- Updated dependencies [70ad462]
- Updated dependencies [e7b3202]
  - @hyperwindmill/caretaker-cli@0.23.0
  - webview-ui@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [546b773]
- Updated dependencies [effd83d]
  - @hyperwindmill/caretaker-cli@0.22.0
  - webview-ui@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [4d9b420]
- Updated dependencies [6c64f44]
- Updated dependencies [eb7af25]
- Updated dependencies [3eb52e2]
  - @hyperwindmill/caretaker-cli@0.21.0
  - webview-ui@0.21.0

## 0.20.0

### Minor Changes

- 8662e9d: Projects can be backed by a remote HTTPS git repository: caretaker clones the repo itself (into the project directory, or a managed folder under `~/.caretaker/repos/` by default), pulls right before each task's worktree is created, and pushes task branches to the remote — after every work cycle (best-effort) and, as a hard gate, before worktrees are removed at task completion or manual discard. Access tokens are stored encrypted and passed to git via an inline credential helper (never on the command line or in `.git/config`); repository URLs carrying embedded credentials are rejected, since those would end up in both. The Projects settings UI gains Repository URL/token fields plus a Clone/Sync button with streamed progress and a derived repo-status badge (`POST /api/projects/:id/sync`, `GET /api/projects/:id/repo-status`).

  Sync is hardened against inherited state: every pull realigns `origin` to the configured URL before touching the network (so the token is never offered to a host the project didn't name), deleting a project removes its managed clone (project ids are reused, and the next project would otherwise inherit the old checkout), and a managed clone that has diverged from its upstream is reset instead of failing `pull --ff-only` forever. Network git operations now time out after 120 s, and discarding a worktree is refused while the task is running — matching the guard task deletion already had.

### Patch Changes

- Updated dependencies [8662e9d]
  - @hyperwindmill/caretaker-cli@0.20.0
  - webview-ui@0.20.0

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
- Updated dependencies [abf3e47]
- Updated dependencies [1653aa1]
- Updated dependencies [032f0ea]
  - @hyperwindmill/caretaker-cli@0.19.0
  - webview-ui@0.19.0

## 0.18.0

### Minor Changes

- ebfd24e: Add an optional separate synthesis endpoint (`ttsEndpoint` + `ttsApiKey`) to voice mode, so synthesis can be routed to a different host than transcription — e.g. a local openai-edge-tts container for Microsoft Neural voices while Speaches handles transcription. The transcription key is never sent to the synthesis host. The managed local backend is now parameterized over a target (`stt` / `tts`) with a two-entry spec table: `GET /api/voice/backend` returns `{ stt, tts }` and the start/stop/delete routes take `?target=stt|tts`. The voice catalogue fetcher now accepts `{"models": [...]}` (not just `{"data": [...]}`) and falls back to `/voices/all` when no TTS model carries its own voices, with voice ids read from the `"name"` key. The Voice settings tab now shows synthesis endpoint/key fields, an "Use Microsoft Edge voices" prefill button, and renders one managed-backend block per container.

### Patch Changes

- e31a33d: Fix the chat UI freezing on long conversations (around 200k tokens) in the web GUI, the
  desktop app and the VSCode sidebar. Markdown is now parsed once per message and cached,
  the message list and its items are memoized so typing in the composer no longer re-renders
  the whole thread, and collapsed tool blocks no longer mount their (often very large)
  results until expanded.
- Updated dependencies [e31a33d]
- Updated dependencies [ebfd24e]
  - @hyperwindmill/caretaker-cli@0.18.0
  - webview-ui@0.18.0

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

### Patch Changes

- Updated dependencies [1db6f1d]
- Updated dependencies [17c28ce]
  - @hyperwindmill/caretaker-cli@0.17.0
  - webview-ui@0.17.0

## 0.16.0

### Minor Changes

- 857cf2f: Add a Delete button for the managed Speaches voice backend: `POST /api/voice/backend/delete` removes the container (`docker rm -f`) while keeping the model-cache volume and image, so a container with stale creation-time state (e.g. frozen DNS after switching networks) can be recreated with Start. Idempotent when the container is already gone; refused with 409 while a start is in flight. The Voice settings tab gains a two-step-confirm Delete button.

### Patch Changes

- Updated dependencies [857cf2f]
  - @hyperwindmill/caretaker-cli@0.16.0
  - webview-ui@0.16.0

## 0.15.1

### Patch Changes

- f12843b: Hide the Voice settings tab in the VSCode sidebar. Voice mode is out of scope
  there (the webview CSP blocks microphone access), and settings for a capability
  a surface cannot offer should not be shown on it — the same pattern that already
  hides the Projects and Scheduler tabs. Voice is configured from the web GUI or
  the desktop app, which share the same on-disk config.
- Updated dependencies [e566551]
- Updated dependencies [f12843b]
  - webview-ui@0.15.1
  - @hyperwindmill/caretaker-cli@0.15.1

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

- Updated dependencies [147bb16]
- Updated dependencies [da1ad0a]
- Updated dependencies [ce0fa39]
  - @hyperwindmill/caretaker-cli@0.15.0
  - webview-ui@0.15.0

## 0.14.2

### Patch Changes

- Updated dependencies [3133b75]
  - @hyperwindmill/caretaker-cli@0.14.2
  - webview-ui@0.14.2

## 0.14.1

### Patch Changes

- Updated dependencies [0eae80b]
- Updated dependencies [d1f0381]
  - @hyperwindmill/caretaker-cli@0.14.1
  - webview-ui@0.14.1

## 0.14.0

### Minor Changes

- 40b303b: New `caretaker-cli config claude` subcommand: one-shot setup that registers caretaker's stdio MCP server (`caretaker-cli mcp`) in your Claude Code user-scope config, so an external Claude Code session can drive caretaker's task/project tools. It checks the `claude` CLI is installed, warns if `caretaker-cli` isn't on PATH, is idempotent (no-op if already configured), and delegates config-writing to `claude mcp add` to stay forward-compatible with Claude Code's config format.
- 776432c: New `caretaker-cli mcp` subcommand: a general-purpose MCP server over stdio that exposes caretaker's `mcp__task__*` task/project tools to external MCP clients (e.g. Claude Code), so they can inspect and steer autonomous tasks/projects symmetrically with in-harness agents — no running web server and no token. The server reuses the exact task-tool definitions and server-wrapping the per-task HTTP bridge uses (extracted into a shared `mcp/task_server.ts`), and its trust boundary is local process access to `CARETAKER_HOME`. The existing token-guarded, per-task `/api/mcp/task` bridge is unchanged.
- 401951d: claude-code agents: `--strict-mcp-config` is now **opt-in per agent** via a new `strictMcp` boolean (default off). Previously the per-run MCP config was always strict, which silently ignored the user's own `~/.claude` MCP servers. Now the default **merges** them with caretaker's, so anything set up for Claude Code (e.g. a `caretaker-cli mcp` stdio server for the `task_*` tools) is available in an in-caretaker chat too. The flag applies uniformly, autonomous task runs included. Turn **Strict MCP config** on in the agent form to restore the isolated (caretaker-only) toolset.

  Behavior change: existing claude-code agents with configured `mcpServers` go from strict to merge on upgrade — set `strictMcp: true` to keep the old behavior.

### Patch Changes

- Updated dependencies [40b303b]
- Updated dependencies [776432c]
- Updated dependencies [401951d]
  - @hyperwindmill/caretaker-cli@0.14.0
  - webview-ui@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [f338b8e]
- Updated dependencies [f338b8e]
- Updated dependencies [f338b8e]
- Updated dependencies [d0b44eb]
  - webview-ui@0.13.1
  - @hyperwindmill/caretaker-cli@0.13.1

## 0.13.0

### Patch Changes

- Updated dependencies [29c61bf]
  - @hyperwindmill/caretaker-cli@0.13.0
  - webview-ui@0.13.0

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

- Updated dependencies [d078b90]
- Updated dependencies [9517ff3]
- Updated dependencies [aac46b1]
  - @hyperwindmill/caretaker-cli@0.12.2
  - webview-ui@0.12.2

## 0.12.1

### Patch Changes

- Updated dependencies [ebe9181]
  - @hyperwindmill/caretaker-cli@0.12.1
  - webview-ui@0.12.1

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

- Updated dependencies [6011525]
- Updated dependencies [5372744]
- Updated dependencies [69d442d]
- Updated dependencies [4cbc578]
- Updated dependencies [8a27f64]
  - @hyperwindmill/caretaker-cli@0.12.0
  - webview-ui@0.12.0

## 0.11.2

### Patch Changes

- Updated dependencies [8e81883]
- Updated dependencies [14efee3]
  - @hyperwindmill/caretaker-cli@0.11.2
  - webview-ui@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies
  - @hyperwindmill/caretaker-cli@0.11.1
  - webview-ui@0.11.1

## 0.11.0

### Patch Changes

- 8e0ce22: Security: remediate GitHub Dependabot alerts.
  - Add `pnpm.overrides` pinning patched versions of transitive deps (undici, form-data, tmp, lodash-es, markdown-it, linkify-it, qs, js-yaml, esbuild) and bump direct `hono` to `^4.12.25`; bump direct `esbuild` to `^0.28.1` in webview-ui and vscode-extension — clears the transitive/direct alerts, no code changes.
  - Replace `xlsx` (SheetJS) with `exceljs` for `.xlsx` reading in `read_document`/`read_attachment`. SheetJS had two unpatched HIGH advisories (ReDoS, prototype pollution) with no npm fix available. **Behavior change:** legacy binary `.xls` is no longer supported (exceljs reads `.xlsx`/`.csv` only); `.xls` now returns an "unsupported format" message suggesting conversion.
  - Wrap a `Buffer` in `Uint8Array` at the desktop tray-icon fallback write to satisfy the refreshed `@types/node` typing.

- Updated dependencies [aa6fc4e]
- Updated dependencies [8e0ce22]
  - @hyperwindmill/caretaker-cli@0.11.0
  - webview-ui@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [3cef808]
- Updated dependencies [50c9a6b]
- Updated dependencies [50c9a6b]
  - caretaker-cli@0.10.1
  - webview-ui@0.10.1

## 0.10.0

### Minor Changes

- 8f3112d: Claude Code as an optional runner: new provider type `claude-code` runs agents
  through `claude -p` (stream-json) on every surface — chat, headless, scheduler,
  and autonomous tasks (task tools exposed via a token-guarded HTTP MCP bridge).
  Agents on such providers use Claude Code's own tools and permission modes
  (new per-agent permission-mode setting; unattended runs force bypassPermissions).

### Patch Changes

- Updated dependencies [7466cd2]
- Updated dependencies [8f3112d]
  - caretaker-cli@0.10.0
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
  - caretaker-cli@0.9.0
  - webview-ui@0.9.0

## 0.8.0

### Minor Changes

- 308a369: Task agent roles and planning phase: assign a distinct PLANNER, DEVELOPER, and REVIEWER agent per project or per task (planner/reviewer degrade onto the developer chain). New default-on PLANNING phase: activated tasks start in `planning`, where the planner agent runs read-only (write/edit/multiedit/bash stripped), iterates across heartbeat cycles, and starts execution explicitly via the new `task_submit_plan` tool — the plan is persisted to the task thread and replayed to the executing agent. The DONE review gate is now toggleable per project/task (`reviewEnabled`, default on) and runs under the reviewer-role agent. New/extended APIs: `PATCH /api/tasks/:id/agent` (role param), `PATCH /api/tasks/:id/flags`, role/flag fields on task and project creation; task tools gain `task_submit_plan`, a `role` param on `task_set_agent`, and role/flag params on `task_create`.

### Patch Changes

- 28bce1c: Hide Projects settings tab from the VSCode extension

  Completes the gating introduced in 59d3703: the VSCode sidebar no longer shows the "Projects" tab in Settings either. Projects (autonomous tasks) is scheduler-driven, and the VSCode surface never boots the scheduler, so the tab was misleading there. The "Projects" settings tab and the Projects screen are now both gated to the `sidebar` layout (web/desktop) only — matching the Scheduler settings tab. Web and desktop surfaces keep full Projects functionality unchanged.

- Updated dependencies [308a369]
- Updated dependencies [defe86c]
- Updated dependencies [28bce1c]
  - caretaker-cli@0.8.0
  - webview-ui@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [f9a2f4e]
- Updated dependencies [5e6498d]
  - caretaker-cli@0.7.0
  - webview-ui@0.7.0

## 0.6.2

### Patch Changes

- Updated dependencies [40aca7b]
  - caretaker-cli@0.6.2
  - webview-ui@0.6.2

## 0.6.1

### Patch Changes

- 5d0c60d: Fix attachments silently dropped in the VSCode sidebar: the webview sent them with the `start` message, but the extension host ignored the field, so the agent never saw attached files (reported as "PDF reading doesn't work"). The host now persists each attachment via `saveAttachment` and passes the records to the harness (`promptAttachments` + `sessionId`), matching the web server behaviour — `read_attachment` now resolves correctly in the sidebar too.
- Updated dependencies [2714e9c]
  - caretaker-cli@0.6.1
  - webview-ui@0.6.1

## 0.6.0

### Minor Changes

- 61a0d81: Add task archive and delete: archived tasks are hidden by default with a "Show archived" toggle and are excluded from the scheduler heartbeat; delete permanently removes a task and its messages from the store. Both are available as MCP tools (task_archive, task_unarchive, task_delete), REST endpoints, and confirm-gated UI actions. A locked/running task cannot be deleted (409) to avoid zombie resurrection by the heartbeat.

### Patch Changes

- Updated dependencies [95dd100]
- Updated dependencies [61a0d81]
- Updated dependencies [ada15d2]
- Updated dependencies [04c6f3e]
  - webview-ui@0.6.0
  - caretaker-cli@0.6.0

## 0.5.0

### Minor Changes

- 699a67d: Add conversation delete to the web app and VSCode sidebar

  The TUI already supported deleting chat sessions; the web GUI and the
  VSCode sidebar did not. Wire a `deleteSession` message through the
  host↔view bridge and handle it in both hosts (the local web server and
  the VSCode sidebar), then expose a delete button (with a confirmation
  prompt) on each conversation row in the sidebar sessions list and the
  conversations dropdown. Deleting the active conversation clears the
  chat view and refreshes the sessions list.

### Patch Changes

- Updated dependencies [97d36f8]
- Updated dependencies [699a67d]
- Updated dependencies [fb5020f]
- Updated dependencies [0704fc5]
- Updated dependencies [06cc49e]
  - caretaker-cli@0.5.0
  - webview-ui@0.5.0

## 0.4.2

### Patch Changes

- Updated dependencies [2656cfc]
  - caretaker-cli@0.4.2
  - webview-ui@0.4.2

## 0.4.1

### Patch Changes

- Updated dependencies [0d70758]
  - caretaker-cli@0.4.1
  - webview-ui@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [0eac4c4]
  - caretaker-cli@0.4.0
  - webview-ui@0.4.0

## 0.3.6

### Patch Changes

- 59d3703: VSCode sidebar no longer exposes the Projects (autonomous tasks) entry point. Projects is scheduler-driven, and the VSCode surface never boots the scheduler, so the button was misleading there. It's now gated to the sidebar layout (web/desktop) only — the same gating already applied to the Scheduler settings tab.
- 08126cf: Fix: model "thinking"/reasoning blocks now appear live during streaming, not only after reloading a past conversation. The harness loop already emitted `onThinking` and persisted the parts, but the surfaces (web server, VSCode sidebar) never forwarded the event and the bridge contract had no `thinking` message, so live turns silently dropped it. Added a `thinking` event to the `HostToView` contract and wired it through both surfaces and the webview reducer.
- cf07a9d: Replace emoji icons with lucide-react across the whole webview UI (chat surface + all settings/scheduler/projects tabs). Icons are SVG that inherit `currentColor`, so they follow the theme (light/dark) and render consistently across platforms — unlike the previous OS-dependent emoji. Icon choices are centralized in a single `icons.ts` module. Also removed the now-unused `@vscode/codicons` dependency from the VSCode extension (it was a dead CSS import; the extension renders the shared webview UI), so the whole product uses one icon system. Icon-button colors were adjusted so the new SVG glyphs stay legible on dark cards.
- Updated dependencies [219ade5]
- Updated dependencies [59d3703]
- Updated dependencies [08126cf]
- Updated dependencies [cf07a9d]
  - webview-ui@0.3.6
  - caretaker-cli@0.3.6

## 0.3.5

### Patch Changes

- Updated dependencies [f9d9e93]
  - caretaker-cli@0.3.5
  - webview-ui@0.3.5

## 0.3.4

### Patch Changes

- Updated dependencies [0cd08e4]
  - caretaker-cli@0.3.4
  - webview-ui@0.3.4

## 0.3.3

### Patch Changes

- Updated dependencies [254936d]
  - caretaker-cli@0.3.3
  - webview-ui@0.3.3

## 0.3.2

### Patch Changes

- Updated dependencies [e30955c]
  - caretaker-cli@0.3.2
  - webview-ui@0.3.2

## 0.3.1

### Patch Changes

- Harden the Windows git-plugin reclone fallback and the extension packaging. The reclone's cache removal now uses Node's built-in retry (maxRetries/retryDelay) to ride out transient Windows file locks (Defender/indexer/host handles), matching the store's atomic-write retry policy. The VSCode extension gains a `vscode:prepublish` script so `vsce package` always rebuilds first and can never ship a stale `dist/` bundle.
- Updated dependencies
  - caretaker-cli@0.3.1
  - webview-ui@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [a48123e]
- Updated dependencies [f0273f4]
- Updated dependencies [805e0ac]
  - caretaker-cli@0.3.0
  - webview-ui@0.3.0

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

- Updated dependencies [7c65a7f]
  - caretaker-cli@0.2.5
  - webview-ui@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [287021a]
  - webview-ui@0.2.4
  - caretaker-cli@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [7f7b33e]
- Updated dependencies [1a3ecbd]
  - caretaker-cli@0.2.3
  - webview-ui@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [77d3d8a]
  - webview-ui@0.2.2
  - caretaker-cli@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [254fba9]
- Updated dependencies [2da7533]
  - webview-ui@0.2.1
  - caretaker-cli@0.2.1
