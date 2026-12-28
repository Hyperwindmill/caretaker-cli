// What a plugin adds to caretaker itself, declared in
// `.caretaker-plugin/extensions.json` next to `.claude-plugin/`. Each key of
// `extensions` is an extension point; new points are new keys. Spec:
// docs/superpowers/specs/2026-12-28-plugin-extensions-design.md

import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import type {
  ExtensionPermission,
  PluginExtensions,
  PluginPagePoint,
  PluginRecord,
} from '../types.js';

export const EXTENSIONS_REL = '.caretaker-plugin/extensions.json';

/** Libraries a plugin may ask for. Closed list: caretaker serves each of them
 *  (webview-ui's plugin-runtime), so adding one is our decision. */
const PROVIDED: Record<string, string[]> = { react: ['19'] };
const PAGE_POINTS: PluginPagePoint[] = ['ui.backdrop'];
const PERMISSIONS: ExtensionPermission[] = ['session:state'];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function readRequirements(raw: unknown): { requirements: Record<string, string>; blocked?: string } {
  if (raw === undefined) return { requirements: {} };
  if (!isRecord(raw)) return { requirements: {}, blocked: '"requirements" must be an object.' };
  const requirements: Record<string, string> = {};
  for (const [name, version] of Object.entries(raw)) {
    const versions = Object.hasOwn(PROVIDED, name) ? PROVIDED[name] : undefined;
    if (!versions) return { requirements: {}, blocked: `It requires "${name}", which this caretaker does not provide.` };
    if (typeof version !== 'string' || !versions.includes(version)) {
      return {
        requirements: {},
        blocked: `It requires ${name} ${JSON.stringify(version)}; this caretaker provides ${versions.join(', ')}.`,
      };
    }
    requirements[name] = version;
  }
  return { requirements };
}

/** Validate the parsed file. An entry that cannot work is skipped with a
 *  warning; a file this caretaker cannot honour as a whole is `blocked`. */
export function parseExtensions(raw: unknown): PluginExtensions {
  const none = (blocked: string): PluginExtensions => ({ requirements: {}, pages: [], warnings: [], blocked });
  if (!isRecord(raw)) return none(`${EXTENSIONS_REL} must hold a JSON object.`);
  if (raw.version !== 1) return none(`Format version ${JSON.stringify(raw.version)} is not supported; this caretaker reads version 1.`);
  const { requirements, blocked } = readRequirements(raw.requirements);
  if (blocked) return none(blocked);
  if (!isRecord(raw.extensions)) return none('"extensions" must be an object.');

  const pages: PluginExtensions['pages'] = [];
  const warnings: string[] = [];
  for (const [key, entries] of Object.entries(raw.extensions)) {
    const point = PAGE_POINTS.find((p) => p === key);
    if (!point) {
      warnings.push(`"${key}" is not an extension point of this caretaker.`);
      continue;
    }
    if (!Array.isArray(entries)) {
      warnings.push(`"${key}" must be a list.`);
      continue;
    }
    entries.forEach((entry: unknown, i) => {
      const skip = (why: string) => warnings.push(`${key}[${i}] ${why}`);
      if (!isRecord(entry)) return skip('must be an object.');
      const { id, entry: file, permissions = [] } = entry;
      if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(id)) return skip('needs an "id" of lowercase letters, digits and dashes.');
      if (pages.some((p) => p.point === point && p.id === id)) return skip(`repeats the id "${id}".`);
      if (typeof file !== 'string' || !/^\.\/.+\.m?js$/.test(file) || file.split(/[\\/]/).slice(1).some((s) => s.startsWith('.'))) {
        return skip('needs an "entry": a .js file of the plugin, starting with "./".');
      }
      if (!Array.isArray(permissions)) return skip('has "permissions" that are not a list.');
      const unknown = permissions.find((p) => !PERMISSIONS.includes(p));
      if (unknown !== undefined) return skip(`asks for the permission ${JSON.stringify(unknown)}, which this caretaker does not have.`);
      pages.push({ point, id, entry: file, permissions: [...new Set(permissions as ExtensionPermission[])] });
    });
  }
  return { requirements, pages, warnings };
}

/** Read a plugin's extensions, or undefined when it declares none. */
export async function discoverPluginExtensions(pluginRoot: string): Promise<PluginExtensions | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(pluginRoot, EXTENSIONS_REL), 'utf-8');
  } catch {
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { requirements: {}, pages: [], warnings: [], blocked: `${EXTENSIONS_REL} is not valid JSON.` };
  }
  const found = parseExtensions(raw);
  const pages: PluginExtensions['pages'] = [];
  for (const page of found.pages) {
    const isFile = await stat(path.join(pluginRoot, page.entry)).then((s) => s.isFile(), () => false);
    if (isFile) pages.push(page);
    else found.warnings.push(`${page.point} "${page.id}": ${page.entry} does not exist.`);
  }
  return { ...found, pages };
}

export function requestedPermissions(extensions: PluginExtensions): string[] {
  return [...new Set(extensions.pages.flatMap((p) => p.permissions))];
}

/** On, and asking for nothing the user has not approved. */
export function extensionsActive(plugin: PluginRecord): boolean {
  const { extensions, approvedPermissions } = plugin;
  if (!extensions || extensions.blocked || !approvedPermissions) return false;
  return requestedPermissions(extensions).every((p) => approvedPermissions.includes(p));
}
