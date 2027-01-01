# Extensions

An extension is something a [plugin](./plugins) adds to caretaker's own interface: a scene behind the chat, a section in the panel beside it, a page with its entry in the menu, a choice for the conversation, a tool that lets the agent move what is on screen.

Extensions work in the web GUI and in the desktop app. The TUI and the VSCode sidebar ignore them.

## Turn them on

Add the plugin's source in **Settings → Plugins**. A plugin with extensions shows a switch and what it adds. When you turn it on, caretaker lists what the plugin will be able to do, including each file or folder it wants to read or change, and asks you to confirm.

Extensions are off until then. If an update asks for more than you approved, caretaker stops them until you turn them on again.

## Write one

Add `.caretaker-plugin/extensions.json` to the root of your plugin, next to `.claude-plugin/` if you have it:

```json
{
  "version": 1,
  "requirements": { "react": "19" },
  "extensions": {
    "ui.backdrop": [
      {
        "id": "avatar",
        "entry": "./caretaker/avatar.js",
        "permissions": ["session:state"]
      }
    ]
  }
}
```

| Field | Meaning |
| --- | --- |
| `version` | Version of this format. Always `1`. |
| `requirements` | Libraries your pages need from caretaker. Optional; see [A page with React](#a-page-with-react). |
| `extensions` | One key for each extension point, each with a list of entries. |
| `name`, `description` | Only for a plugin that has no `.claude-plugin/` folder. There, `name` is required. |

The extension points:

| Point | What it adds |
| --- | --- |
| [`ui.backdrop`](#pages) | A page behind the messages of the chat. |
| [`ui.panel`](#in-the-chat-s-panel) | A section in the panel on the right of the chat. |
| [`ui.view`](#pages) | A full page, with its entry in caretaker's menu. |
| [`ui.composer`](#a-choice-for-the-conversation) | A menu in the panel on the right of the chat. |
| [`agent.tool`](#a-tool-for-the-agent) | A tool the agent can call. |

Every entry has an `id`: up to 31 lowercase letters, digits and dashes, unique within its point. The ids of the pages are unique across the three page points.

A wrong `version` or an unknown requirement stops all the extensions of the plugin. An entry with a mistake, or an extension point this caretaker does not have, is skipped. Settings → Plugins says why.

## Pages

`ui.backdrop`, `ui.panel` and `ui.view` are pages: code of yours that runs in an isolated frame. Menus and tools belong to a page, which does the work.

| Field | Meaning |
| --- | --- |
| `id` | See above. |
| `entry` | A `.js` or `.mjs` module of the plugin, starting with `./`. |
| `permissions` | What the page may do. Optional; see [Permissions](#permissions). |
| `label` | Required by `ui.view`: the name in the menu, up to 12 characters. Required by `ui.panel`: the title of the section, up to 60. |
| `height` | `ui.panel` only: the height in pixels, from 40 to 800. Optional; 220 if you leave it out. |

A backdrop is transparent, covers the area of the messages and gets no clicks or keys. On a wide window it is wider than the conversation, which is a centred column of at most 864 pixels: what you place against the left or right edge stands beside the messages, and ends up behind them when the window is narrow. It is loaded while the chat is on screen, a view while it is open.

### In the chat's panel

A `ui.panel` page is a section of **Details**, the first tab of the [panel on the right of the chat](../introduction/conversations#the-panel-on-the-right). It can be clicked and typed in, scrolls when its content is taller than `height`, and is as wide as the user makes the panel, up to 528 pixels.

```json
"ui.panel": [
  {
    "id": "card",
    "entry": "./caretaker/card.js",
    "label": "Companion",
    "height": 260,
    "permissions": ["session:state"]
  }
]
```

The page is loaded while the chat is on screen, and stays loaded when the user closes the panel or looks at a canvas.

A plugin can have a backdrop and a panel page together. The user can close the panel, so the backdrop can stand in for it, and leave the drawing to the panel when that is on screen:

```js
const inPanel = caretaker.getContext().panel;
```

`panel` is true while the sections of Details can be seen. In a React page `usePanelOpen()` says the same and follows the changes. A caretaker older than this point skips `ui.panel` with a warning and keeps the rest of the plugin; there `panel` is undefined, so the backdrop goes on drawing. Importing `usePanelOpen` fails there and takes the page with it: if your plugin must work on older versions too, use `getContext().panel` with `subscribe`.

### A page with React

With `"react": "19"` in `requirements`, `entry` exports a component as its default. Import React as usual and do not bundle it:

```js
import { createElement } from 'react';
import { useSession } from '@caretaker/ui';

const pose = (name) => new URL(`./poses/${name}.svg`, import.meta.url).href;

export default function Avatar() {
  const { state } = useSession();
  return createElement('img', {
    src: pose(state),
    style: { position: 'absolute', right: 24, bottom: 24, width: 160 },
  });
}
```

These can be imported: `react`, `react/jsx-runtime`, `react-dom` and `@caretaker/ui`. Browsers do not read JSX or TypeScript, so compile them first and keep those imports external. With esbuild:

```sh
esbuild src/avatar.tsx --bundle --format=esm --jsx=automatic \
  --external:react --external:react/jsx-runtime --external:react-dom \
  --external:@caretaker/ui --outfile=caretaker/avatar.js
```

Commit the compiled file: caretaker does not build plugins.

`@caretaker/ui` gives:

| Name | What it is |
| --- | --- |
| `useSession()` | `{ state }` of the open chat. |
| `useChoice(menu)` | The value chosen in one of the plugin's menus. |
| `usePanelOpen()` | Whether the [panel's sections](#in-the-chat-s-panel) are on screen. |
| `useToolCall(tool, handler)` | Calls `handler(args)` when the agent uses one of the plugin's tools. |
| `useFilesVersion()` | A number that changes when the files may have changed. |
| `useLanguage()` | The language of the interface, such as `en` or `it`. |
| `useTheme()` | `light` or `dark`. |
| `caretaker` | The object below, for everything that is not a hook. |

### A page without React

Leave `requirements` out and export a function named `mount`. It gets an element and the `caretaker` object:

```js
export function mount(element, caretaker) {
  const draw = () => {
    element.textContent = caretaker.getContext().session?.state ?? '';
  };
  caretaker.subscribe(draw);
  draw();
}
```

| `caretaker` | What it does |
| --- | --- |
| `getContext()` | What the page knows now: `session` (`{ state }`), `choices` (of all the plugin's menus, by menu id), `files` (the number of `useFilesVersion`), `language` (such as `en` or `it`), `theme` (`light` or `dark`), `panel` ([whether the panel's sections are on screen](#in-the-chat-s-panel)). |
| `subscribe(listener)` | Calls back when any of that changes. Returns the way to stop. |
| `setOptions(menu, options)` | The options of a menu: a list of `{ value, label }`. |
| `setInstructions(text)` | [Instructions for the agent](#instructions-for-the-agent). |
| `onToolCall(listener)` | Calls back with `(tool, args)`. Returns the way to stop. |
| `files` | [The user's files](#the-user-s-files). |

### Look

Pages start with caretaker's font and text colour on a transparent background. These CSS variables hold its colours: `--caretaker-text`, `--caretaker-muted`, `--caretaker-accent`, `--caretaker-button`, `--caretaker-danger`, `--caretaker-surface` and `--caretaker-border`. They change with the theme: a page that uses them, and no colours of its own for text, is right in both.

## Permissions

| Permission | What the page can do |
| --- | --- |
| `session:state` | Know whether the open chat is `idle`, `working`, `waiting` (caretaker needs your answer) or in `error`. |
| `session:instructions` | Add instructions for the agent to each message. |
| `read:~/<path>` | Read a file, or a folder and all it holds, in the user's home. |
| `write:~/<path>` | The same, and also change, create and delete. |

Without `session:state`, `useSession()` always answers `idle` and `getContext().session` is undefined. A plugin with an `agent.tool` also asks the user for that, with nothing to declare.

## A choice for the conversation

caretaker draws the menu, in the panel on the right of the chat, in the same section as the plugin's `ui.panel` page if it has one; the page gives the options and hears what is chosen.

```json
"ui.composer": [
  { "id": "character", "type": "select", "label": "Character", "page": "avatar" }
]
```

| Field | Meaning |
| --- | --- |
| `id` | See above. |
| `type` | Always `select`. |
| `label` | The name next to the menu, up to 60 characters. |
| `page` | The `id` of a page of the plugin. |
| `remember` | What a new conversation starts with: `"agent"`, the last choice made with the same agent, or `"all"`, the last one made with any agent. Optional; `"agent"` if you leave it out. |

```js
import { useEffect } from 'react';
import { caretaker, useChoice } from '@caretaker/ui';

// inside the component
const character = useChoice('character');
useEffect(() => {
  caretaker.setOptions('character', [
    { value: 'off', label: 'Off' },
    { value: 'owl', label: 'Owl' },
  ]);
}, []);
```

The menu appears once it has options. The first one is chosen until the user picks another, so it is also where a choice goes when its option disappears. caretaker saves the choice with the conversation, so reopening it brings the choice back.

A new conversation starts with the last choice made with its agent; an agent never used with the menu starts with the first option. If the choice should follow the user from one agent to the next, add `"remember": "all"` to the menu.

Give the menu to a backdrop or a panel page: a view is loaded only while it is open.

## Instructions for the agent

A page with `session:instructions` can give the agent a personality, a role or a way of answering:

```js
caretaker.setInstructions('You are Hoot, a calm owl. Answer in short sentences.');
```

From then on caretaker adds the text to the system prompt of each message sent from this window, up to 20,000 characters. Call it again to replace the text, or with `''` to stop. While there is some, the plugin's section in the panel says so. It works with every kind of agent.

## A tool for the agent

```json
"agent.tool": [
  {
    "id": "pose",
    "description": "Show an expressive pose, with an optional short line.",
    "parameters": {
      "type": "object",
      "properties": {
        "pose": { "type": "string", "enum": ["plan", "eureka"] },
        "line": { "type": "string", "maxLength": 80 }
      },
      "required": ["pose"]
    },
    "page": "avatar"
  }
]
```

`parameters` is a JSON Schema of type `object`, and `page` is the `id` of a page of the plugin. A call only does what your pages do with it:

```js
useToolCall('pose', ({ pose, line }) => show(pose, line));
```

The agent is always told `Done.`, so a page cannot answer it. caretaker does not check the arguments against the schema: check them in the page.

Every page of the plugin that is loaded gets the call, not only the one in `page`. So a backdrop and a [panel page](#in-the-chat-s-panel) can both listen, and the one that is drawing shows it: the panel page gets the call also while the panel is closed. If none of the pages is loaded, the call is lost.

Up to caretaker 0.64.0 only the page in `page` gets it: name there the one that must have it on those versions too, such as the backdrop.

Who can use it:

- **Native agents**: choose it in the agent's tool picker, as `ext__<plugin>__<tool>`, like any other tool.
- **Claude Code and ACP agents**: they get it as soon as the plugin is on. An ACP agent gets its tools when a conversation starts, so open a new one.

Only chats of the web GUI and the desktop app have these tools. Scheduled services, tasks and sub-agents do not. Since not every agent has the tool, write instructions such as "if you have the pose tool, use it".

## The user's files

A page has no access to the disk. It asks caretaker, which checks each request against the paths the user approved for that page:

```js
const { files } = caretaker;

await files.list('~/.claude/companions');
// [{ name: 'zed', kind: 'folder' }]  (empty when the folder does not exist)

const file = await files.read('~/.claude/companions/zed/persona.md');
// { content, version }, or null when there is no such file

await files.write('~/.claude/companions/zed/persona.md', text, { version: file.version });
// { version }

await files.remove('~/.claude/companions/zed/persona.md', { version });
```

Paths start with `~/`, use `/` on every system and are the ones you declared or below them. `write` creates the folders that are missing. `remove` deletes one file, or an empty folder. A file can have up to 5 MB. For images and other binary files pass `encoding: 'base64'` to `read` and `write`.

Other programs may change the same files. That is why `write` and `remove` want the `version` you read, or `null` for a file that must not exist yet: if the file is no longer that one, nothing is written. A request that fails throws an `Error` with a `code`:

| `code` | Meaning |
| --- | --- |
| `denied` | The path was not approved. |
| `changed` | The file is not the one you read. Read it again. |
| `invalid` | A wrong request: no `version`, too large, not a file. |
| `failed` | The system refused; the message says how. |

To notice changes, read the files again when `useFilesVersion()` changes: after a page of caretaker writes, when the agent's turn starts and ends, and when the user comes back to the window. Do not throw away what the user is editing when that happens.

caretaker's own folder is never given out, whatever the plugin declares.

## What a page can and cannot do

A page can load the files of its own plugin with an address relative to `import.meta.url`: scripts, CSS, JSON, Markdown, SVG, PNG, JPEG, GIF, WebP and WOFF2. Files and folders whose name starts with a dot are never served.

It cannot reach the internet, caretaker's API, the rest of the interface, cookies or browser storage. It keeps nothing between two openings, except the menu choices and the files it may write. Forms cannot be submitted and `alert`, `confirm` and `prompt` do nothing: use buttons and your own messages.

Press **Sync Now** after you change the plugin's files.
