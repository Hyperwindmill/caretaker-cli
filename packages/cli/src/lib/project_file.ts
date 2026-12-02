/**
 * `.caretaker/project.json`: the team-shareable part of a project's settings,
 * versioned with the repository. Import fills the project form (nothing runs
 * until the user saves); the form writes it back only on an explicit save with
 * the project's `syncProjectFile` box ticked. caretaker never commits it.
 * Spec: docs/superpowers/specs/2026-12-02-project-file-design.md
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectConfig, ProjectFileSettings } from 'caretaker-types';
import { commandEnv } from '../harness/tools/builtin/shell-env.js';
import { atomicWriteFile } from '../cli/web/scheduler/telegram_window.js';

export const PROJECT_FILE_REL = '.caretaker/project.json';

const exec = promisify(execFile);

const LIST_KEYS = ['bootstrapCommands', 'teardownCommands'] as const;
const BOOL_KEYS = ['planningEnabled', 'reviewEnabled', 'sddEnabled'] as const;
/** Serialisation order. */
const KEY_ORDER = [
  'bootstrapCommands',
  'teardownCommands',
  'dockerImage',
  'maxRunSeconds',
  'planningEnabled',
  'reviewEnabled',
  'sddEnabled',
] as const;

/** Applies the omission rules shared by parsing and export: blank entries
 *  dropped, empty lists / blank strings / null omitted. Throws on wrong types. */
function clean(raw: Record<string, unknown>): ProjectFileSettings {
  const out: ProjectFileSettings = {};
  for (const key of LIST_KEYS) {
    const v = raw[key];
    if (v == null) continue;
    if (!Array.isArray(v) || v.some((e) => typeof e !== 'string')) {
      throw new Error(`${key} must be an array of strings`);
    }
    const list = (v as string[]).map((e) => e.trim()).filter(Boolean);
    if (list.length) out[key] = list;
  }
  if (raw.dockerImage != null) {
    if (typeof raw.dockerImage !== 'string') throw new Error('dockerImage must be a string');
    if (raw.dockerImage.trim()) out.dockerImage = raw.dockerImage.trim();
  }
  if (raw.maxRunSeconds != null) {
    const n = raw.maxRunSeconds;
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) {
      throw new Error('maxRunSeconds must be a positive integer');
    }
    out.maxRunSeconds = n;
  }
  for (const key of BOOL_KEYS) {
    const v = raw[key];
    if (v == null) continue;
    if (typeof v !== 'boolean') throw new Error(`${key} must be true or false`);
    out[key] = v;
  }
  return out;
}

/** Unknown keys are ignored (a newer caretaker may add some); wrong types throw. */
export function parseProjectFile(text: string): ProjectFileSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('.caretaker/project.json must contain a JSON object');
  }
  return clean(raw as Record<string, unknown>);
}

export function projectFileFromConfig(p: ProjectConfig): ProjectFileSettings {
  return clean({
    bootstrapCommands: p.bootstrapCommands,
    teardownCommands: p.teardownCommands,
    dockerImage: p.dockerImage,
    maxRunSeconds: p.maxRunSeconds,
    planningEnabled: p.planningEnabled,
    reviewEnabled: p.reviewEnabled,
    sddEnabled: p.sddEnabled,
  });
}

/** Known keys in fixed order, then `keep`'s keys this version does not know
 *  (written by a newer caretaker), so a sync never deletes them. */
export function serializeProjectFile(s: ProjectFileSettings, keep: Record<string, unknown> = {}): string {
  const ordered: Record<string, unknown> = {};
  for (const key of KEY_ORDER) if (s[key] !== undefined) ordered[key] = s[key];
  for (const [key, value] of Object.entries(keep)) {
    if (!(KEY_ORDER as readonly string[]).includes(key)) ordered[key] = value;
  }
  return JSON.stringify(ordered, null, 2) + '\n';
}

export function sameProjectFile(a: ProjectFileSettings, b: ProjectFileSettings): boolean {
  return serializeProjectFile(a) === serializeProjectFile(b);
}

/**
 * Remote → the https form the project form accepts: `git@host:path` and
 * `ssh://user@host[:port]/path` become `https://host/path` (the SSH port means
 * nothing over https), credentials in an https URL are stripped so a token in
 * `.git/config` never reaches the form. Anything else is returned as-is.
 */
export function normalizeRemote(url: string): string {
  const u = url.trim();
  const scp = !u.includes('://') && /^[^@/\s]+@([^:/\s]+):(.+)$/.exec(u);
  if (scp) return `https://${scp[1]}/${scp[2].replace(/^\/+/, '')}`;
  // String surgery, not `new URL`: credentials must go for every scheme, in
  // any case, even when the URL does not parse.
  const m = /^([a-z][a-z0-9+.-]*):\/\/(?:[^/@]*@)?(.*)$/i.exec(u);
  if (!m) return u;
  const scheme = m[1].toLowerCase();
  if (scheme === 'ssh') return `https://${m[2].replace(/^([^/:]+):\d+/, '$1')}`;
  return `${scheme}://${m[2]}`;
}

/** null when the file (or the directory) does not exist; throws on invalid content. */
export async function readProjectFile(dir: string): Promise<ProjectFileSettings | null> {
  let text: string;
  try {
    text = await readFile(join(dir, PROJECT_FILE_REL), 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw err;
  }
  return parseProjectFile(text);
}

export async function writeProjectFile(dir: string, s: ProjectFileSettings): Promise<void> {
  let keep: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(await readFile(join(dir, PROJECT_FILE_REL), 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) keep = raw;
  } catch {
    // Missing or unreadable: nothing to keep, the file is written fresh.
  }
  await mkdir(join(dir, '.caretaker'), { recursive: true });
  await atomicWriteFile(join(dir, PROJECT_FILE_REL), serializeProjectFile(s, keep));
}

/** `origin` of the repo at `dir`, normalised; null on any failure (no repo, no origin, no dir). */
export async function readOriginRemote(dir: string): Promise<string | null> {
  try {
    const { stdout } = await exec('git', ['remote', 'get-url', 'origin'], {
      cwd: dir,
      env: commandEnv(),
      timeout: 10_000,
    });
    const url = stdout.trim();
    return url ? normalizeRemote(url) : null;
  } catch {
    return null;
  }
}
