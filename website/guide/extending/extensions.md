# Extensions

An extension is something a [plugin](./plugins) adds to caretaker's own interface. The first extension point is a scene behind the chat; more will follow in the same file.

Extensions work in the web GUI and in the desktop app. The TUI and the VSCode sidebar ignore them.

## Turn them on

Add the plugin's source in **Settings → Plugins**. A plugin with extensions shows a switch, what it adds and what it can see. Extensions are off until you turn them on. If an update asks to see more than you approved, caretaker stops them until you turn them on again.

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
| `requirements` | Libraries your pages need from caretaker. Optional; see below. |
| `extensions` | One key for each extension point, each with a list of entries. |
| `name`, `description` | Only for a plugin that has no `.claude-plugin/` folder. There, `name` is required. |

Each entry of `ui.backdrop` has:

| Field | Meaning |
| --- | --- |
| `id` | Lowercase letters, digits and dashes, unique within the list. |
| `entry` | A `.js` or `.mjs` module of the plugin, starting with `./`. |
| `permissions` | What the page may know. Optional. |

A wrong `version` or an unknown requirement stops all the extensions of the plugin. An entry with a mistake, or an extension point this caretaker does not have, is skipped. Settings → Plugins says why.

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

### A page without React

Leave `requirements` out and export a function named `mount`:

```js
export function mount(element, caretaker) {
  const draw = () => {
    element.textContent = caretaker.getContext().session?.state ?? '';
  };
  caretaker.subscribe(draw);
  draw();
}
```

### Permissions

| Permission | What the page gets |
| --- | --- |
| `session:state` | `idle`, `working`, `waiting` (caretaker needs your answer) or `error`, for the open chat. |

Without it, `useSession()` always answers `idle` and `getContext().session` is undefined.

## What a page can and cannot do

A page runs in an isolated frame. It can load the files of its own plugin with an address relative to `import.meta.url`: scripts, CSS, JSON, Markdown, SVG, PNG, JPEG, GIF, WebP and WOFF2. Files and folders whose name starts with a dot are never served.

It cannot reach the internet, caretaker's API, the rest of the interface, cookies or browser storage, so it keeps nothing between two openings. A backdrop is transparent, covers the area of the messages, sits behind them and gets no clicks or keys.

Press **Sync Now** after you change the plugin's files.
