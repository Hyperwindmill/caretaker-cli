// The app's side of the plugin pages: who may speak to it, and what they hear.
// Pure TypeScript, no React.

import type { PluginPage } from './bridge.js';
import type { State } from './chat_state.js';
import type { Theme } from './theme.js';

export type SessionState = 'idle' | 'working' | 'waiting' | 'error';

/** What a page is told, marked so that neither side mistakes other messages for it. */
export interface PageContext {
  caretaker: 1;
  type: 'context';
  /** Absent without the `session:state` permission. */
  session?: { state: SessionState };
  /** What is chosen in each of the plugin's menus, by menu id. */
  choices: Record<string, string>;
  /** Changes when the files the page reads may have changed. */
  files: number;
  /** The language of the GUI, such as `en` or `it`. */
  language: string;
  theme: Theme;
  /** Whether the chat's panel, with the plugin's `ui.panel` pages, is on screen. */
  panel: boolean;
}

/** A call of the agent to one of the plugin's tools. */
export interface PageToolCall {
  caretaker: 1;
  type: 'tool';
  tool: string;
  args: unknown;
}

/** The answer to a `files` request. */
export interface PageReply {
  caretaker: 1;
  type: 'reply';
  id: number;
  result?: unknown;
  error?: { code: string; message: string };
}

export interface SelectOption {
  value: string;
  label: string;
}

/** What a page may say, checked: it is the plugin's code. */
export type PageMessage =
  | { type: 'ready' }
  | { type: 'options'; select: string; options: SelectOption[] }
  | { type: 'instructions'; text: string }
  | { type: 'files'; id: number; request: Record<string, unknown> };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const MAX_OPTIONS = 200;
const MAX_TEXT = 100;

export function readPageMessage(data: unknown): PageMessage | null {
  if (!isRecord(data) || data.caretaker !== 1) return null;
  switch (data.type) {
    case 'ready':
      return { type: 'ready' };
    case 'options': {
      if (typeof data.select !== 'string' || !Array.isArray(data.options)) return null;
      const options = data.options
        .filter((o): o is SelectOption => isRecord(o) && typeof o.value === 'string' && typeof o.label === 'string')
        .slice(0, MAX_OPTIONS)
        .map(({ value, label }) => ({ value, label: label.slice(0, MAX_TEXT) }));
      return { type: 'options', select: data.select, options };
    }
    case 'instructions':
      return typeof data.text === 'string' ? { type: 'instructions', text: data.text } : null;
    case 'files':
      return typeof data.id === 'number' && isRecord(data.request) ? { type: 'files', id: data.id, request: data.request } : null;
    default:
      return null;
  }
}

/** What a menu shows: the choice, or the first option when there is none or it
 *  is gone. */
export function chosenOption(options: SelectOption[] | undefined, choice: string | undefined): string | undefined {
  return options?.find((o) => o.value === choice)?.value ?? options?.[0]?.value;
}

export function sessionStateOf(chat: Pick<State, 'status' | 'pendingConfirms'>): SessionState {
  if (chat.pendingConfirms.length > 0) return 'waiting';
  if (chat.status === 'streaming') return 'working';
  return chat.status === 'error' ? 'error' : 'idle';
}

export function pageContext(
  page: Pick<PluginPage, 'key' | 'permissions'>,
  now: { state: SessionState; options: Record<string, SelectOption[]>; choices: Record<string, string>; files: number; language: string; theme: Theme; panel: boolean },
): PageContext {
  const choices: Record<string, string> = {};
  // The menus of all its pages: what one is given, another may draw.
  const plugin = pluginOf(page);
  for (const key of Object.keys(now.options)) {
    const value = chosenOption(now.options[key], now.choices[key]);
    if (value !== undefined && pluginOf({ key }) === plugin) choices[key.slice(plugin.length + 1)] = value;
  }
  return {
    caretaker: 1,
    type: 'context',
    ...(page.permissions.includes('session:state') ? { session: { state: now.state } } : {}),
    choices,
    files: now.files,
    language: now.language,
    theme: now.theme,
    panel: now.panel,
  };
}

/** Whose page or menu it is, by its key `<plugin id>/<id>`. */
const pluginOf = ({ key }: { key: string }): string => key.slice(0, key.lastIndexOf('/'));

export interface PluginSection {
  id: string;
  title: string;
  selects: PluginPage['selects'];
  /** It gives the agent instructions. */
  speaks: boolean;
  panel?: PluginPage;
}

/** What the plugins have in the chat's panel: a section for each, and one for
 *  each further `ui.panel` page. */
export function pluginSections(
  pages: PluginPage[],
  options: Record<string, SelectOption[]>,
  instructions: Record<string, string>,
): PluginSection[] {
  return [...new Set(pages.map(pluginOf))].flatMap((id) => {
    const own = pages.filter((page) => pluginOf(page) === id);
    const selects = own.flatMap((page) => page.selects).filter((select) => options[select.key]?.length);
    const speaks = own.some((page) => instructions[page.key]?.trim());
    const [panel, ...others] = own.filter((page) => page.point === 'ui.panel');
    const title = panel?.label ?? (selects.length === 1 ? selects[0]!.label : own[0]!.plugin);
    return [
      // The key of a page holds it in place when the menus come and go.
      ...(panel || selects.length > 0 || speaks ? [{ id, title, selects, speaks, panel }] : []),
      ...others.map((page) => ({ id: page.key, title: page.label!, selects: [], speaks: false, panel: page })),
    ];
  });
}

const frames = new Map<unknown, (data: unknown) => void>();

/** Hear the messages of one iframe's window; returns the way to stop. */
export function listenToFrame(source: unknown, onMessage: (data: unknown) => void): () => void {
  frames.set(source, onMessage);
  return () => frames.delete(source);
}

/** The server's messages reach the app as `message` events on the window, and
 *  any iframe can post there too. Messages from another window go to the
 *  frame's own listener, or nowhere: never to the app. */
export function gateFrameMessage(
  event: Pick<MessageEvent, 'source' | 'data' | 'stopImmediatePropagation'>,
  self: unknown,
): void {
  if (!event.source || event.source === self) return;
  event.stopImmediatePropagation();
  frames.get(event.source)?.(event.data);
}

/** Must run before any other `message` listener is added. */
export function installFrameGate(): void {
  window.addEventListener('message', (e) => gateFrameMessage(e, window), true);
}

const pages = new Map<string, Set<(call: PageToolCall) => void>>();

/** Take the tool calls for a page that is loaded; returns the way to stop. */
export function takeToolCalls(key: string, deliver: (call: PageToolCall) => void): () => void {
  const takers = pages.get(key) ?? new Set();
  pages.set(key, takers.add(deliver));
  return () => takers.delete(deliver);
}

/** `key` is the page the tool names. Every page of its plugin hears the call: a
 *  backdrop and a panel page can take turns at drawing it, and pages cannot
 *  speak to each other. One that is not loaded misses it. */
export function deliverToolCall(key: string, tool: string, args: unknown): void {
  const plugin = pluginOf({ key });
  for (const [page, takers] of pages) {
    if (pluginOf({ key: page }) === plugin) takers.forEach((deliver) => deliver({ caretaker: 1, type: 'tool', tool, args }));
  }
}
