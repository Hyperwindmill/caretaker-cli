// The files of a conversation's folder, for the editor of the panel. For the
// view only, on the main port (see isApiPath): the same limits as the agents'
// file tools, and nothing is written over a version the user has not seen.

import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import fg from 'fast-glob';
import type { Context, Hono } from 'hono';
import type { EditorAt } from 'webview-ui/bridge';
import { fileVersion } from '../../harness/tools/read_mark.js';
import { OutsideRootError, resolveToolPath } from '../../harness/tools/sandbox.js';
import { CodedError } from '../../lib/coded.js';
import { changesOf, discard, before } from './file_changes.js';
import { git, isGitRepo } from '../../lib/task_git.js';
import { sessionDir } from '../../session/folders.js';
import { readSession } from '../../session/store.js';
import { loadAgents } from '../../store/json.js';

/** More than this is not a file to edit in a page. */
export const MAX_EDIT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_NAMES = 50_000;

/** Not SVG, which is text and can hold scripts. */
const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

export interface FileEntry {
  name: string;
  dir?: boolean;
  /** By git. */
  ignored?: boolean;
}

export type FileContent = { version: string } & (
  | { content: string }
  | { image: true }
  /** Why it is not shown. */
  | { not: 'text' | 'small' }
);

/** What the user saved by hand since the agent was last told, by conversation.
 *  In memory: `write` refuses a changed file anyway. */
const edited = new Map<string, Set<string>>();

/** For the next message: the agent is told which files, not what is in them. */
export function editedNote(sessionId: string): string {
  const paths = edited.get(sessionId);
  edited.delete(sessionId);
  if (!paths) return '';
  return `[Note from caretaker, not written by the user: since your last turn the user has edited these files by hand, or put them back as they were before a change (one that was new is then gone). Look at them again before you change them, and keep what the user did.]\n${[...paths].map((p) => `- ${p}`).join('\n')}`;
}

/** Says which file is open, never what is in it. */
export function openFileNote(at: EditorAt | undefined): string {
  if (!at) return '';
  const lines = !at.from ? '' : at.to ? `, with lines ${at.from}-${at.to} selected` : `, with the cursor on line ${at.from}`;
  return `[Note from caretaker, not written by the user: beside the chat the user has this file open${lines}${at.unsaved ? ' and with changes not saved yet, which are not on disk' : ''}. It may have nothing to do with the message.]\n- ${at.path}`;
}

/** In what the model reads, not in what the chat shows. */
export function addNote(record: { content: string; expanded?: string }, note: string): void {
  if (note) record.expanded = `${record.expanded ?? record.content}\n\n${note}`;
}

export async function inFolder(dir: string, path: string): Promise<string> {
  if (!(await stat(dir).then((s) => s.isDirectory(), () => false))) throw new CodedError('error.chatFolderGone', undefined, ` ${dir}`);
  try {
    return resolveToolPath({ workingDir: dir }, path || '.');
  } catch (err) {
    if (err instanceof OutsideRootError) throw new CodedError('error.fileOutside');
    throw err;
  }
}

export const gone = (err: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '') ? new CodedError('error.fileGone') : err;

async function ignoredIn(dir: string, names: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (names.length === 0 || !(await isGitRepo(dir))) return out;
  for (let i = 0; i < names.length; i += 500) {
    // It exits with 1 when none is.
    const found = await git(dir, ['-c', 'core.quotePath=false', 'check-ignore', '--', ...names.slice(i, i + 500).map((n) => `./${n}`)]).catch(() => '');
    for (const path of found.split('\n')) out.add(path.slice(2));
  }
  return out;
}

/** One folder: what is in the others is asked when they are opened. */
export async function listFolder(dir: string, path: string): Promise<FileEntry[]> {
  const abs = await inFolder(dir, path);
  const found = await readdir(abs, { withFileTypes: true }).catch((err) => {
    throw gone(err);
  });
  const entries = await Promise.all(
    found
      .filter((e) => e.name !== '.git')
      .map(async (e) => ({
        name: e.name,
        dir: e.isDirectory() || (e.isSymbolicLink() && (await stat(join(abs, e.name)).then((s) => s.isDirectory(), () => false))),
      })),
  );
  const ignored = await ignoredIn(abs, entries.map((e) => e.name));
  return entries
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    .map(({ name, dir: isDir }) => ({ name, ...(isDir ? { dir: true } : {}), ...(ignored.has(name) ? { ignored: true } : {}) }));
}

/** Every file by name, for the search: what git ignores is left out. */
export async function fileNames(dir: string): Promise<string[]> {
  await inFolder(dir, '');
  if (await isGitRepo(dir)) {
    const out = await git(dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return [...new Set(out.split('\0').filter(Boolean))].slice(0, MAX_NAMES);
  }
  const names: string[] = [];
  const found = fg.stream('**/*', { cwd: dir, dot: true, followSymbolicLinks: false, suppressErrors: true, ignore: ['**/node_modules/**', '**/.git/**'] });
  for await (const name of found) if (names.push(String(name)) >= MAX_NAMES) break;
  return names;
}

const isImage = (path: string, size: number) => extname(path).toLowerCase() in IMAGES && size <= MAX_IMAGE_BYTES;

export async function openFile(dir: string, path: string): Promise<FileContent> {
  const abs = await inFolder(dir, path);
  // Before the content: a change in between is then seen as one.
  const info = await stat(abs).catch((err) => {
    throw gone(err);
  });
  const version = `${info.mtimeMs}:${info.size}`;
  if (!info.isFile()) return { version, not: 'text' };
  if (isImage(path, info.size)) return { version, image: true };
  if (info.size > MAX_EDIT_BYTES) return { version, not: 'small' };
  const content = textOf(await readFile(abs));
  return content === null ? { version, not: 'text' } : { version, content };
}

/** Null for what is not text, or not in UTF-8: it would be saved with its letters spoiled. */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Returns the new version. `seen` is the one the user edited; null to write over whatever is there. */
export async function saveFile(dir: string, path: string, content: string, seen: string | null): Promise<string> {
  const abs = await inFolder(dir, path);
  if (seen !== null && (await fileVersion(abs)) !== seen) throw new CodedError('error.fileChanged');
  await mkdir(dirname(abs), { recursive: true });
  // In place, as the agents' tools do: it keeps the file's permissions and its links.
  await writeFile(abs, content, 'utf-8');
  return (await fileVersion(abs)) ?? '';
}

/** The conversation's folder. `asked` is the one the view shows: an edit begun
 *  in one folder must not land in another, where the chat has moved meanwhile. */
async function folderOf(agentId: string, sessionId: string, asked?: string): Promise<{ dir: string; from?: string }> {
  const { meta } = await readSession(agentId, sessionId);
  const dir = await sessionDir(meta, (await loadAgents()).find((a) => a.id === agentId));
  if (!dir) throw new CodedError('error.chatNoFolder');
  const from = meta.worktree?.from;
  if (!asked || asked === dir) return { dir, from };
  // A file left open there can still be saved.
  if (asked === from || asked === meta.leftWorktree?.workingDir) return { dir: asked };
  throw new CodedError('error.chatMoved', undefined, ` ${dir}`);
}

export function registerChatFiles(app: Hono): void {
  const route = (method: 'get' | 'post' | 'put', name: string, run: (c: Context, dir: string, sessionId: string, from?: string) => Promise<object>) =>
    app[method](`/api/files/:agentId/:sessionId/${name}`, async (c: Context) => {
      try {
        const sessionId = c.req.param('sessionId')!;
        const { dir, from } = await folderOf(c.req.param('agentId')!, sessionId, c.req.query('dir'));
        const answer = await run(c, dir, sessionId, from);
        return answer instanceof Response ? answer : c.json(answer);
      } catch (err) {
        if (err instanceof CodedError) return c.json({ error: err.message, ...err.by }, 409);
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
      }
    });
  const touched = (sessionId: string, file: string) => edited.set(sessionId, (edited.get(sessionId) ?? new Set()).add(file));
  const path = (c: Context) => c.req.query('path') ?? '';

  route('get', 'list', async (c, dir) => ({ dir, entries: await listFolder(dir, path(c)) }));
  route('get', 'names', async (_c, dir) => ({ names: await fileNames(dir) }));
  route('get', 'open', (c, dir) => openFile(dir, path(c)));
  route('get', 'image', async (c, dir) => {
    const abs = await inFolder(dir, path(c));
    const size = await stat(abs).then((s) => (s.isFile() ? s.size : Infinity), () => Infinity);
    if (!isImage(abs, size)) return new Response('Not found', { status: 404 });
    return new Response(new Uint8Array(await readFile(abs)), {
      headers: {
        'content-type': IMAGES[extname(abs).toLowerCase()],
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-cache',
        'content-security-policy': "sandbox; default-src 'none'",
      },
    });
  });
  // Asked every few seconds for the open ones. Null for what is no longer there.
  route('post', 'versions', async (c, dir) => {
    const { paths } = (await c.req.json()) as { paths: string[] };
    const found = await Promise.all(
      paths.slice(0, 200).map(async (p) => [p, (await inFolder(dir, p).then(fileVersion, () => undefined)) ?? null] as const),
    );
    return { versions: Object.fromEntries(found) };
  });
  route('put', 'save', async (c, dir, sessionId) => {
    const { path: file, content, version } = (await c.req.json()) as { path?: unknown; content?: unknown; version?: unknown };
    if (typeof file !== 'string' || !file || typeof content !== 'string' || (typeof version !== 'string' && version !== null)) {
      return new Response('path, content and version are needed', { status: 400 });
    }
    const saved = await saveFile(dir, file, content, version);
    touched(sessionId, file);
    return { version: saved };
  });
  // `of=branch`: since the conversation's branch was made, commits included.
  route('get', 'changes', async (c, dir, _id, from) => ({
    ...((await changesOf(dir, c.req.query('of') === 'branch' ? from : undefined)) ?? { files: null }),
    ...(from ? { branch: true } : {}),
  }));
  route('get', 'before', async (c, dir) => before(dir, path(c), c.req.query('base') ?? ''));
  route('post', 'discard', async (c, dir, sessionId) => {
    const { path: file, base, version } = (await c.req.json()) as { path?: unknown; base?: unknown; version?: unknown };
    if (typeof file !== 'string' || !file || typeof base !== 'string' || (typeof version !== 'string' && version !== null)) {
      return new Response('path, base and version are needed', { status: 400 });
    }
    await discard(dir, file, base, version);
    touched(sessionId, file);
    return { ok: true };
  });
}
