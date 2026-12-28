// The files of the user's home a plugin page may read and change. The page
// itself has no access to the disk: each request comes here, and is checked
// against the folders and files the user approved for that page
// (`read:~/<path>`, `write:~/<path>`; the second includes the first).

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rmdir, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { atomicWriteFile } from '../cli/web/scheduler/telegram_window.js';
import { dataDir } from '../store/json.js';

export const MAX_PLUGIN_FILE = 5 * 1024 * 1024;

export type FileErrorCode = 'denied' | 'changed' | 'invalid' | 'failed';

export class PluginFileError extends Error {
  constructor(
    readonly code: FileErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** `~/a/b` with every part a plain name, so that a path means what it reads. */
export const isHomePath = (p: string): boolean =>
  /^~(\/[^/\\\0:]+)+$/.test(p) && !p.split('/').some((s) => s === '.' || s === '..');

const isInside = (file: string, root: string): boolean => file === root || file.startsWith(root + path.sep);

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT';

/** The real path, links followed, of something that may not exist yet. */
async function resolveReal(file: string): Promise<string> {
  try {
    return await realpath(file);
  } catch (err) {
    if (!isMissing(err)) throw err;
    return path.join(await resolveReal(path.dirname(file)), path.basename(file));
  }
}

const toDisk = (p: string): string => path.join(homedir(), ...p.split('/').slice(1));

/** Where `asked` is on disk, or a `denied` error. */
async function resolveAllowed(permissions: string[], asked: unknown, access: 'read' | 'write'): Promise<string> {
  const refuse = () => new PluginFileError('denied', `This page may not ${access} ${JSON.stringify(asked)}.`);
  if (typeof asked !== 'string' || !isHomePath(asked)) throw refuse();
  const file = await resolveReal(toDisk(asked));
  // Our own state holds what the user approved and the agents' configuration.
  const own = await resolveReal(dataDir());
  if (isInside(file, own)) throw refuse();
  for (const permission of permissions) {
    const [, kind, root] = /^(read|write):(.+)$/.exec(permission) ?? [];
    if (!root || (access === 'write' && kind !== 'write')) continue;
    if (asked !== root && !asked.startsWith(`${root}/`)) continue;
    // A link inside the folder may not lead outside it.
    if (isInside(file, await resolveReal(toDisk(root)))) return file;
  }
  throw refuse();
}

const versionOf = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex').slice(0, 32);

async function readCurrent(file: string): Promise<Buffer | null> {
  const info = await stat(file).catch((err) => {
    if (isMissing(err)) return null;
    throw err;
  });
  if (!info) return null;
  if (!info.isFile()) throw new PluginFileError('invalid', 'This is not a file.');
  if (info.size > MAX_PLUGIN_FILE) throw new PluginFileError('invalid', 'The file is too large.');
  return readFile(file);
}

/** Refuse when the file is not as the page last saw it (`null`: not there). */
async function expectVersion(file: string, version: unknown): Promise<void> {
  if (version !== null && typeof version !== 'string') {
    throw new PluginFileError('invalid', 'Give the "version" the file had when it was read, or null for a new file.');
  }
  const body = await readCurrent(file);
  if ((body ? versionOf(body) : null) !== version) {
    throw new PluginFileError('changed', 'The file changed since it was read.');
  }
}

export interface FileRequest {
  op?: unknown;
  path?: unknown;
  content?: unknown;
  encoding?: unknown;
  version?: unknown;
}

async function run(permissions: string[], req: FileRequest): Promise<unknown> {
  const encoding = req.encoding === 'base64' ? 'base64' : 'utf8';
  switch (req.op) {
    case 'list': {
      const dir = await resolveAllowed(permissions, req.path, 'read');
      const entries = await readdir(dir).catch((err) => {
        if (isMissing(err)) return [];
        throw err;
      });
      const found = await Promise.all(
        entries.sort().map(async (name) => {
          const info = await stat(path.join(dir, name)).catch(() => null);
          const kind = info?.isDirectory() ? 'folder' : info?.isFile() ? 'file' : null;
          return kind && { name, kind };
        }),
      );
      return found.filter(Boolean);
    }
    case 'read': {
      const body = await readCurrent(await resolveAllowed(permissions, req.path, 'read'));
      return body && { content: body.toString(encoding), version: versionOf(body) };
    }
    case 'write': {
      const file = await resolveAllowed(permissions, req.path, 'write');
      if (typeof req.content !== 'string') throw new PluginFileError('invalid', 'The "content" must be text.');
      const body = Buffer.from(req.content, encoding);
      if (body.length > MAX_PLUGIN_FILE) throw new PluginFileError('invalid', 'The file is too large.');
      await expectVersion(file, req.version);
      await mkdir(path.dirname(file), { recursive: true });
      await atomicWriteFile(file, body);
      return { version: versionOf(body) };
    }
    case 'remove': {
      const file = await resolveAllowed(permissions, req.path, 'write');
      const isFolder = await stat(file).then((s) => s.isDirectory(), () => false);
      if (isFolder) await rmdir(file); // an empty one only
      else {
        await expectVersion(file, req.version);
        await unlink(file);
      }
      return null;
    }
    default:
      throw new PluginFileError('invalid', 'Unknown operation.');
  }
}

let last: Promise<unknown> = Promise.resolve();

/** One at a time, so that nothing changes between the check of a version and
 *  the write. Other programs are not held: they can still slip in between. */
export function pluginFileRequest(permissions: string[], req: FileRequest): Promise<unknown> {
  const result = last.then(async () => {
    try {
      return await run(permissions, req);
    } catch (err) {
      if (err instanceof PluginFileError) throw err;
      throw new PluginFileError('failed', (err as NodeJS.ErrnoException).code ?? String(err));
    }
  });
  last = result.catch(() => {});
  return result;
}
