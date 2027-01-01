# Plugin extensions

Plugins can bring skills, commands, agents and MCP servers. Extensions let them add to caretaker's own interface. The format is documented for authors in `website/guide/extending/extensions.md`; this file records the decisions behind it.

## Decisions

- **Inside existing plugins, in our own file.** `.caretaker-plugin/extensions.json` sits next to `.claude-plugin/`, so one plugin serves both tools and Claude Code never reads a field it does not know. A plugin made only for caretaker needs just this file, with a `name`.
- **A key for each extension point.** New points are new keys. An older caretaker skips a key it does not know and says so.
- **Requirements are not permissions.** `requirements` names libraries caretaker supplies, from a closed list (`react` `19`); `permissions` names what a page may know or do, files included. An unmet requirement blocks the plugin's extensions, as its pages could not run.
- **Code runs in an isolated iframe**, never in the app's page. The web server's main port has no authentication, so a script on its origin could do everything the user can.
- **Off by default, one switch for each plugin.** The approval records the permissions that were shown. An update that asks for more needs a new approval.

## Isolation

| Threat | What stops it |
| --- | --- |
| Reading the app's page, storage or cookies | `sandbox="allow-scripts"`, without `allow-same-origin` |
| Calling the API, the WebSocket or another site | the page's CSP: `default-src 'none'`, and only its own files and our runtime |
| Navigating its own frame to an API route or another site | the app page's `frame-src`, limited to `/plugin-ui/` |
| Posting a forged server message to the app | `installFrameGate`, the first `message` listener of the window |
| Reading other files of the computer through its own | real path inside the plugin root, no hidden names, known file types only |

Since the frame has no origin, module requests carry `Origin: null`. Its files are therefore served with `Access-Control-Allow-Origin: *`, and the origin guard lets `null` through for `GET /plugin-ui/*` only, still checking `Host`.

CSP sources name the server as the browser does (`Host`, and `X-Forwarded-Host` behind a proxy), because `'self'` means nothing without an origin. An IPv6 literal cannot be written in a CSP source, so pages do not load when the GUI is opened as `http://[::1]:3000`.

## Points beyond the pages

- **Everything belongs to a page.** A menu (`ui.composer`) and a tool (`agent.tool`) name the page that feeds them, so there is one kind of plugin code and one place where it runs. No plugin code runs in the server.
- **caretaker draws the menu.** The page sends options and is told the choice. The choice is on the session's meta record (`pluginChoices`, latest wins) and in `ui-state.json` as the start of new sessions: the last one made with the same agent, or with any agent when the menu declares `"remember": "all"`.
- **Instructions come from the view with each `start`**, as the page that writes them lives there. The server keeps only those of pages with the approved permission, and adds them to the system prompt in all three runners. The chat names the plugin, since the text is not in the conversation.
- **A tool only reaches the plugin's pages.** All those that are loaded hear a call, whichever page the tool names: a backdrop and a panel page take turns at drawing it, and isolated pages could not pass it on. It answers `Done.` and has no effect on the computer. Native agents opt in through the tool picker, as for every capability tool. External runners have no caretaker picker: the approval of the plugin covers them, and the tool goes through the MCP bridge with a token bound to the session. The token lives as long as the process, because an ACP agent is given its servers once.

## Files

- **Only through functions caretaker gives to the page**, on the paths the user approved, reading and writing told apart. The app makes the request for the frame it came from; the page cannot make it itself (its CSP, and the origin guard for a `null` origin).
- **Declared in `permissions`**, so the confirmation and the new approval after an update are the ones that already exist.
- **The same file as other programs** (Claude Code, for the companions), so a write carries the version that was read and is refused when the file changed. There is no lock another program would honour: a change in the instant between check and rename is lost.
- **No watcher.** Pages are told to look again after a write, at the start and end of a turn, and when the window gets the focus back. That covers an agent and a program in another window at no cost.
- `CARETAKER_HOME` is always refused: it holds the approvals themselves.

## Not in this version

Panels, buttons, themes, and storage for pages other than the user's files.
