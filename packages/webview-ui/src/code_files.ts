// The files open in the chat's panel, by conversation. Kept here and not in the
// tab, so that what is not saved is still there after looking at another chat.

import { useSyncExternalStore } from 'react';
import i18n from './i18n/index.js';
import type { Buffer, Place } from './editor/editor.js';
import type { EditorAt } from './bridge.js';
import { errorOf } from './server_text.js';

export interface FileEntry {
  name: string;
  dir?: boolean;
  ignored?: boolean;
}

export interface OpenFile {
  path: string;
  /** The folder it was opened in: the conversation may have moved since. */
  dir: string;
  /** `deleted` is not on disk any more: it shows what was in it. */
  kind: 'loading' | 'text' | 'image' | 'notText' | 'notSmall' | 'deleted' | 'failed';
  error?: string;
  /** The one on disk that the buffer comes from. */
  version: string;
  buffer?: Buffer;
  dirty: boolean;
  saving?: boolean;
  /** Somebody else has changed it, or taken it away, and there is something unsaved here. */
  clash?: 'changed' | 'gone';
  /** As it was in the commit the changes are counted from, null when it was not there. */
  before?: { base: string; content: string | null; not?: 'text' | 'small' };
}

export interface FileChange {
  path: string;
  state: 'new' | 'changed' | 'deleted';
  added?: number;
  removed?: number;
}

/** What is different in the folder, whoever did it. `files` is null outside a repository. */
export interface Changes {
  files: FileChange[] | null;
  base: string;
  more?: boolean;
  /** It has a branch of its own, which can be looked at whole. */
  branch?: boolean;
}

/** An agent's path as one of the folder's, null for what is outside it. */
export function pathInFolder(path: string, dir: string): string | null {
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(dir);
  const plain = (p: string) => (windows ? p.replace(/\\/g, '/') : p).replace(/\/+$/, '');
  const parts: string[] = [];
  let rest = plain(path);
  if (rest.startsWith('/') || (windows && /^[A-Za-z]:/.test(rest))) {
    const root = `${plain(dir)}/`;
    const same = windows ? rest.toLowerCase().startsWith(root.toLowerCase()) : rest.startsWith(root);
    if (!same) return null;
    rest = rest.slice(root.length);
  }
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (!parts.pop()) return null;
  }
  return parts.join('/') || null;
}

/** The names that hold every word, those with it in the file's own name first. */
export function matchNames(names: readonly string[], query: string, most = 100): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found: { name: string; rank: number }[] = [];
  for (const name of names) {
    const low = name.toLowerCase();
    if (!words.every((w) => low.includes(w))) continue;
    const own = low.slice(low.lastIndexOf('/') + 1);
    const last = words[words.length - 1];
    found.push({ name, rank: own.startsWith(last) ? 0 : own.includes(last) ? 1 : 2 });
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, most)
    .map((f) => f.name);
}

let editor: Promise<typeof import('./editor/editor.js')> | null = null;
/** Served apart from the app's own bundle; a name esbuild does not follow. */
function loadEditor() {
  const at = '/editor/editor.js';
  editor ??= import(at).catch((err) => {
    editor = null;
    throw err;
  }) as Promise<typeof import('./editor/editor.js')>;
  return editor;
}

const phrases = (): Record<string, string> => ({
  Find: i18n.t('code.find.find'),
  Replace: i18n.t('code.find.replaceWith'),
  next: i18n.t('code.find.next'),
  previous: i18n.t('code.find.previous'),
  all: i18n.t('code.find.all'),
  'match case': i18n.t('code.find.matchCase'),
  'by word': i18n.t('code.find.byWord'),
  regexp: i18n.t('code.find.regexp'),
  replace: i18n.t('code.find.replace'),
  'replace all': i18n.t('code.find.replaceAll'),
  close: i18n.t('code.find.close'),
  'Go to line': i18n.t('code.find.goToLine'),
  go: i18n.t('code.find.go'),
  '$ unchanged lines': i18n.t('code.sameLines'),
  '$ more lines': i18n.t('code.moreLines'),
});

export class CodeFiles {
  /** Whether the conversation has the tab. */
  open = false;
  files: OpenFile[] = [];
  activeKey: string | null = null;
  /** The folders of the tree that are open, and what is in those already asked for. */
  expanded = new Set<string>();
  folders = new Map<string, FileEntry[]>();
  /** What the user is asked about before closing it. */
  asking: { file?: OpenFile; lost: OpenFile[] } | null = null;
  /** And before putting a whole file back. */
  discarding: FileChange | null = null;
  view: 'files' | 'changes' = 'files';
  /** Everything since the branch was made, and not only what is in no commit. */
  whole = false;
  changes: Changes | null = null;
  treeError: string | undefined;
  names: string[] | null = null;
  private listeners = new Set<() => void>();
  private count = 0;
  private checking = false;

  constructor(
    private base: string,
    public dir: string,
  ) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  revision = (): number => this.count;
  private tell(): void {
    this.count++;
    for (const fn of this.listeners) fn();
  }

  static key = (f: Pick<OpenFile, 'dir' | 'path'>): string => `${f.dir}\0${f.path}`;
  get active(): OpenFile | undefined {
    return this.files.find((f) => CodeFiles.key(f) === this.activeKey);
  }
  /** What the agent can be told of the file on screen. */
  get at(): EditorAt | null {
    const file = this.active;
    if (!this.open || !file || file.dir !== this.dir || file.kind === 'loading' || file.kind === 'failed') return null;
    const lines = file.kind === 'text' ? file.buffer?.lines() : undefined;
    return { path: file.path, ...(lines && { from: lines.from, ...(lines.to > lines.from ? { to: lines.to } : {}) }), ...(file.dirty ? { unsaved: true as const } : {}) };
  }
  get unsaved(): OpenFile[] {
    return this.files.filter((f) => f.dirty);
  }

  url(name: string, query: Record<string, string> = {}, dir = this.dir): string {
    return `${this.base}/${name}?${new URLSearchParams({ dir, ...query })}`;
  }
  private async ask<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(errorOf(body) ?? `HTTP ${res.status}`), { code: body.code as string | undefined });
    return body as T;
  }

  setOpen(open: boolean): void {
    this.open = open;
    if (!open) for (const f of [...this.files]) this.drop(f);
    this.tell();
  }

  /** The conversation works elsewhere: what is unsaved of the folder it left stays open. */
  moveTo(dir: string): void {
    if (dir === this.dir) return;
    for (const f of this.files.filter((f) => f.dir !== dir && !f.dirty)) this.drop(f);
    this.dir = dir;
    this.expanded.clear();
    this.folders.clear();
    this.names = null;
    this.changes = null;
    this.view = 'files';
    this.whole = false;
    this.discarding = null;
    this.tell();
    if (this.open) void this.refreshTree();
  }

  async refreshTree(): Promise<void> {
    const { dir } = this;
    const before = this.names;
    await Promise.all([this.loadChanges(), ...['', ...this.expanded].map((path) => this.loadFolder(path))]);
    if (before && dir === this.dir) await this.loadNames();
  }

  private async loadFolder(path: string): Promise<void> {
    const { dir } = this;
    try {
      const { entries } = await this.ask<{ entries: FileEntry[] }>(this.url('list', { path }));
      if (dir !== this.dir) return;
      this.folders.set(path, entries);
      if (!path) this.treeError = undefined;
    } catch (err) {
      if (dir !== this.dir) return;
      if (path) {
        this.expanded.delete(path);
        this.folders.delete(path);
      } else this.treeError = (err as Error).message;
    }
    this.tell();
  }

  async loadNames(): Promise<void> {
    const { dir } = this;
    const { names } = await this.ask<{ names: string[] }>(this.url('names')).catch(() => ({ names: [] as string[] }));
    // The same list stays the same object: every message looks its paths up in it.
    if (dir !== this.dir || JSON.stringify(names) === JSON.stringify(this.names)) return;
    this.names = names;
    this.tell();
  }

  changeOf(file: Pick<OpenFile, 'dir' | 'path'> | undefined): FileChange | undefined {
    return file?.dir === this.dir ? this.changes?.files?.find((c) => c.path === file.path) : undefined;
  }

  setView(view: 'files' | 'changes', whole = this.whole): void {
    const other = whole !== this.whole;
    this.view = view;
    this.whole = whole;
    if (view === 'files') for (const f of this.files.filter((f) => f.kind === 'deleted')) this.drop(f);
    this.tell();
    if (other || view === 'changes') void this.loadChanges();
    void this.compare(this.active);
  }

  async loadChanges(): Promise<void> {
    const { dir, whole } = this;
    const changes = await this.ask<Changes>(this.url('changes', whole ? { of: 'branch' } : {})).catch(() => null);
    // A failure leaves what was known.
    if (!changes || dir !== this.dir || whole !== this.whole || JSON.stringify(changes) === JSON.stringify(this.changes)) return;
    this.changes = changes;
    if (!changes.files) this.view = 'files';
    for (const f of this.files.filter((f) => f.kind === 'deleted')) {
      const now = this.changeOf(f)?.state;
      if (!now) this.drop(f);
      else if (now !== 'deleted') void this.load(f, false);
    }
    this.tell();
    await this.compare(this.active);
  }

  private async loadBefore(file: OpenFile): Promise<void> {
    const base = this.changes?.base;
    if (this.view !== 'changes' || !base || file.dir !== this.dir || file.before?.base === base) return;
    const found = await this.ask<Omit<NonNullable<OpenFile['before']>, 'base'>>(this.url('before', { path: file.path, base }, file.dir));
    file.before = { base, ...found };
  }

  /** The file's buffer with its differences, or without where they are not looked at. */
  private async compare(file: OpenFile | undefined): Promise<void> {
    if (!file?.buffer) return;
    try {
      await this.loadBefore(file);
    } catch (err) {
      file.error = (err as Error).message;
      this.tell();
      return;
    }
    const { before } = file;
    if (this.view !== 'changes' || file.dir !== this.dir || !before || before.not) return file.buffer?.compare(null);
    // Another one is on its way.
    if (before.base !== this.changes?.base) return;
    file.buffer?.compare(before.content ?? '', before.content === null || file.kind === 'deleted' ? undefined : i18n.t('code.discard'));
  }

  /** Asks first, unless nothing is lost. */
  discard(change: FileChange): void {
    if (change.state === 'deleted') return void this.putBack(change);
    this.discarding = change;
    this.tell();
  }

  async putBack(change: FileChange, wrap = false): Promise<void> {
    this.discarding = null;
    this.tell();
    const file = this.files.find((f) => f.dir === this.dir && f.path === change.path);
    if (!file || !this.changes) return;
    file.saving = true;
    try {
      await this.ask(this.url('discard', {}, file.dir), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: file.path, base: this.changes.base, version: change.state === 'deleted' ? null : file.version }),
      });
      file.saving = false;
      file.dirty = false;
      if (change.state === 'new') this.drop(file);
      else await this.load(file, wrap);
    } catch (err) {
      file.saving = false;
      file.error = (err as Error).message;
    }
    this.tell();
    await this.loadChanges();
  }

  toggleFolder(path: string): void {
    if (!this.expanded.delete(path)) {
      this.expanded.add(path);
      void this.loadFolder(path);
    }
    this.tell();
  }

  async show(path: string, place?: Place, wrap = false): Promise<void> {
    const known = this.files.find((f) => f.dir === this.dir && f.path === path);
    const file: OpenFile = known ?? { path, dir: this.dir, kind: 'loading', version: '', dirty: false };
    if (!known) this.files.push(file);
    this.activeKey = CodeFiles.key(file);
    // A line opened from the chat may be one that the changes leave out.
    if (this.view === 'changes' && (place || !this.changeOf(file))) this.setView('files');
    this.tell();
    if (!known || file.kind === 'failed') await this.load(file, wrap);
    else await this.compare(file);
    if (place) file.buffer?.goTo(place);
  }

  private async load(file: OpenFile, wrap: boolean): Promise<void> {
    if (file.kind === 'deleted') {
      file.buffer?.close();
      file.buffer = undefined;
    }
    try {
      const [found, { openBuffer }] = await Promise.all([
        this.ask<{ version: string; content?: string; image?: true; not?: 'text' | 'small' }>(this.url('open', { path: file.path }, file.dir)),
        loadEditor(),
        // Its differences are there from the start. A failure is told below.
        this.loadBefore(file).catch(() => {}),
      ]);
      // Typed in meanwhile, or closed.
      if (file.dirty || !this.files.includes(file)) return;
      file.version = found.version;
      file.error = undefined;
      file.clash = undefined;
      if (found.content !== undefined) {
        if (!file.buffer?.reload(found.content)) {
          file.buffer?.close();
          file.buffer = openBuffer(found.content, {
            ...this.options(file, wrap),
            onChange: () => this.edited(file),
          });
        }
        file.kind = 'text';
        await this.compare(file);
      } else {
        file.buffer?.close();
        file.buffer = undefined;
        file.kind = found.image ? 'image' : found.not === 'small' ? 'notSmall' : 'notText';
      }
    } catch (err) {
      if ((err as { code?: string }).code === 'error.fileGone' && !file.buffer && (await this.showDeleted(file, wrap))) return this.tell();
      if (file.buffer) file.dirty = file.buffer.dirty();
      else file.kind = 'failed';
      file.error = (err as Error).message;
    }
    this.tell();
  }

  private options(file: OpenFile, wrap: boolean) {
    return { name: file.path.slice(file.path.lastIndexOf('/') + 1), wrap, phrases: phrases(), label: file.path, onMove: () => this.tell() };
  }

  private async showDeleted(file: OpenFile, wrap: boolean): Promise<boolean> {
    if (this.view !== 'changes') return false;
    await this.loadBefore(file).catch(() => {});
    if (!file.before || (file.before.content === null && !file.before.not)) return false;
    const { openBuffer } = await loadEditor();
    file.kind = 'deleted';
    file.error = undefined;
    file.version = '';
    if (!file.before.not) file.buffer = openBuffer('', { ...this.options(file, wrap), readOnly: true, onChange: () => {} });
    await this.compare(file);
    return true;
  }

  private edited(file: OpenFile): void {
    const dirty = file.buffer?.dirty() ?? false;
    if (dirty === file.dirty) return;
    file.dirty = dirty;
    this.tell();
  }

  /** `over`: whatever is on disk now. */
  async save(file: OpenFile, over = false): Promise<void> {
    if (!file.buffer || file.saving || (!file.dirty && !over)) return;
    const { content, done } = file.buffer.toSave();
    file.saving = true;
    file.error = undefined;
    this.tell();
    try {
      const { version } = await this.ask<{ version: string }>(this.url('save', {}, file.dir), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: file.path, content, version: over ? null : file.version }),
      });
      file.version = version;
      file.clash = undefined;
      done();
      file.dirty = file.buffer?.dirty() ?? false;
    } catch (err) {
      if ((err as { code?: string }).code === 'error.fileChanged') file.clash = 'changed';
      else file.error = (err as Error).message;
    }
    file.saving = false;
    this.tell();
    void this.loadChanges();
  }

  /** What is here is given up for what is on disk. */
  async takeTheirs(file: OpenFile, wrap: boolean): Promise<void> {
    file.dirty = false;
    await this.load(file, wrap);
  }

  /** Whether the open files are still as they were. Asked every few seconds. */
  async check(wrap: boolean): Promise<void> {
    // In a large folder git may take longer than the wait between two.
    if (this.checking) return;
    this.checking = true;
    try {
      if (this.view === 'changes') await this.loadChanges();
      await this.checkFiles(wrap);
    } finally {
      this.checking = false;
    }
  }
  private async checkFiles(wrap: boolean): Promise<void> {
    for (const dir of new Set(this.files.map((f) => f.dir))) {
      const asked = this.files.filter((f) => f.dir === dir && f.version && !f.saving).map((file) => ({ file, version: file.version }));
      if (asked.length === 0) continue;
      const answer = await this.ask<{ versions: Record<string, string | null> }>(this.url('versions', {}, dir), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: asked.map(({ file }) => file.path) }),
      }).catch(() => null);
      if (!answer) continue;
      for (const { file, version } of asked) {
        const now = answer.versions[file.path];
        // Saved here while the answer was on its way.
        if (file.saving || file.version !== version || now === undefined) continue;
        const clash = now === version ? undefined : now === null ? 'gone' : 'changed';
        if (clash === 'changed' && !file.dirty) await this.load(file, wrap);
        else if (clash !== file.clash) {
          file.clash = clash;
          this.tell();
        }
      }
    }
  }

  private drop(file: OpenFile): void {
    const at = this.files.indexOf(file);
    if (at < 0) return;
    this.files.splice(at, 1);
    file.buffer?.close();
    if (this.activeKey === CodeFiles.key(file)) {
      const next = this.files[at] ?? this.files[at - 1];
      this.activeKey = next ? CodeFiles.key(next) : null;
    }
  }
  /** Asks first when something would be lost. Without a file, the whole tab. */
  close(file?: OpenFile, anyway = false): void {
    const lost = (file ? [file] : this.files).filter((f) => f.dirty);
    if (lost.length > 0 && !anyway) this.asking = { file, lost };
    else {
      this.asking = null;
      if (file) this.drop(file);
      else return this.setOpen(false);
    }
    this.tell();
  }
  stay(): void {
    this.asking = null;
    this.discarding = null;
    this.tell();
  }
  activate(file: OpenFile): void {
    this.activeKey = CodeFiles.key(file);
    this.tell();
    void this.compare(file);
  }
}

const chats = new Map<string, CodeFiles>();

export function codeFiles(agentId: string, sessionId: string, dir: string): CodeFiles {
  let files = chats.get(sessionId);
  if (!files) chats.set(sessionId, (files = new CodeFiles(`/api/files/${encodeURIComponent(agentId)}/${encodeURIComponent(sessionId)}`, dir)));
  return files;
}

/** A deleted conversation's files cannot be saved any more. */
export function forgetCodeFiles(sessionId: string): void {
  chats.get(sessionId)?.setOpen(false);
  chats.delete(sessionId);
}

export function useCodeFiles(files: CodeFiles | null): void {
  useSyncExternalStore(files?.subscribe ?? never, files?.revision ?? zero);
}
const never = () => () => {};
const zero = () => 0;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if ([...chats.values()].some((c) => c.unsaved.length > 0)) e.preventDefault();
  });
}
