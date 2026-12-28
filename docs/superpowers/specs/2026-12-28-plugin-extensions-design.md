# Plugin extensions

Plugins can bring skills, commands, agents and MCP servers. Extensions let them add to caretaker's own interface. The format is documented for authors in `website/guide/extending/extensions.md`; this file records the decisions behind it.

## Decisions

- **Inside existing plugins, in our own file.** `.caretaker-plugin/extensions.json` sits next to `.claude-plugin/`, so one plugin serves both tools and Claude Code never reads a field it does not know. A plugin made only for caretaker needs just this file, with a `name`.
- **A key for each extension point.** New points are new keys. An older caretaker skips a key it does not know and says so.
- **Requirements are not permissions.** `requirements` names libraries caretaker supplies, from a closed list (`react` `19`); `permissions` names what a page may know. An unmet requirement blocks the plugin's extensions, as its pages could not run.
- **Code runs in an isolated iframe**, never in the app's page. The web server's main port has no authentication, so a script on its origin could do everything the user can.
- **Off by default, one switch for each plugin.** The approval records the permissions that were shown. An update that asks for more needs a new approval.

## Isolation

| Threat | What stops it |
| --- | --- |
| Reading the app's page, storage or cookies | `sandbox="allow-scripts"`, without `allow-same-origin` |
| Calling the API, the WebSocket or another site | the page's CSP: `default-src 'none'`, and only its own files and our runtime |
| Navigating its own frame to an API route or another site | the app page's `frame-src`, limited to `/plugin-ui/` |
| Posting a forged server message to the app | `installFrameGate`, the first `message` listener of the window |
| Reading other files of the computer | real path inside the plugin root, no hidden names, known file types only |

Since the frame has no origin, module requests carry `Origin: null`. Its files are therefore served with `Access-Control-Allow-Origin: *`, and the origin guard lets `null` through for `GET /plugin-ui/*` only, still checking `Host`.

CSP sources name the server as the browser does (`Host`, and `X-Forwarded-Host` behind a proxy), because `'self'` means nothing without an origin. An IPv6 literal cannot be written in a CSP source, so pages do not load when the GUI is opened as `http://[::1]:3000`.

## Not in the first version

Other extension points (a choice next to the composer, session instructions, the pose an agent picks, panels, views, actions, themes) and any storage for pages.
