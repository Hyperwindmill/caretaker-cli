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
  PluginPageSpec,
  PluginRecord,
  PluginSelectSpec,
  PluginToolSpec,
} from '../types.js';
import { isHomePath } from './extension_files.js';

export const EXTENSIONS_REL = '.caretaker-plugin/extensions.json';

/** Libraries a plugin may ask for. Closed list: caretaker serves each of them
 *  (webview-ui's plugin-runtime), so adding one is our decision. */
const PROVIDED: Record<string, string[]> = { react: ['19'] };
const PAGE_POINTS: PluginPagePoint[] = ['ui.backdrop', 'ui.view', 'ui.panel'];
const POINTS: string[] = [...PAGE_POINTS, 'ui.composer', 'agent.tool'];
const PERMISSIONS: ExtensionPermission[] = ['session:state', 'session:instructions'];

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

const MAX_LABEL = 60;
/** The menu entries sit under their icons, in a narrow column. */
const MAX_MENU_LABEL = 12;
/** Of a section of the chat's panel, in pixels. */
const PANEL_HEIGHT = { min: 40, max: 800, unset: 220 };
const ID = /^[a-z0-9][a-z0-9-]{0,30}$/;

const isFilePermission = (p: string): boolean => /^(read|write):/.test(p) && isHomePath(p.slice(p.indexOf(':') + 1));

const isLabel = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;

const isPermission = (p: unknown): p is ExtensionPermission =>
  typeof p === 'string' && (PERMISSIONS.includes(p as ExtensionPermission) || isFilePermission(p));

function blockedExtensions(blocked: string): PluginExtensions {
  return { requirements: {}, pages: [], selects: [], tools: [], permissions: [], warnings: [], blocked };
}

type Entry = Record<string, unknown> & { id: string };

function readPage(point: PluginPagePoint, entry: Entry): PluginPageSpec | string {
  const { id, entry: file, permissions = [], label, height = PANEL_HEIGHT.unset } = entry;
  if (typeof file !== 'string' || !/^\.\/.+\.m?js$/.test(file) || file.split(/[\\/]/).slice(1).some((s) => s.startsWith('.'))) {
    return 'needs an "entry": a .js file of the plugin, starting with "./".';
  }
  if (!Array.isArray(permissions)) return 'has "permissions" that are not a list.';
  const unknown = permissions.find((p) => !isPermission(p));
  if (unknown !== undefined) return `asks for the permission ${JSON.stringify(unknown)}, which this caretaker does not have.`;
  const page = { point, id, entry: file, permissions: [...new Set(permissions as ExtensionPermission[])] };
  if (point === 'ui.backdrop') return page;
  if (point === 'ui.panel') {
    if (!isLabel(label, MAX_LABEL)) return `needs a "label" for its title, of up to ${MAX_LABEL} characters.`;
    if (!(typeof height === 'number' && height >= PANEL_HEIGHT.min && height <= PANEL_HEIGHT.max)) {
      return `has a "height" that is not a number of pixels from ${PANEL_HEIGHT.min} to ${PANEL_HEIGHT.max}.`;
    }
    return { ...page, label: label.trim(), height };
  }
  if (!isLabel(label, MAX_MENU_LABEL)) return `needs a "label" for the menu, of up to ${MAX_MENU_LABEL} characters.`;
  return { ...page, label: label.trim() };
}

function readSelect({ id, type, label, page, remember }: Entry): PluginSelectSpec | string {
  if (type !== 'select') return 'needs the "type" "select", the only one there is.';
  if (!isLabel(label, MAX_LABEL)) return `needs a "label" of up to ${MAX_LABEL} characters.`;
  if (remember !== undefined && remember !== 'agent' && remember !== 'all') return 'has a "remember" that is not "agent" or "all".';
  return { id, label: label.trim(), page: String(page), ...(remember ? { remember } : {}) };
}

function readTool({ id, description, parameters, page }: Entry): PluginToolSpec | string {
  if (typeof description !== 'string' || !description.trim()) return 'needs a "description" for the agent.';
  if (!isRecord(parameters) || parameters.type !== 'object') return 'needs "parameters": a JSON Schema of type "object".';
  return { id, description: description.trim(), parameters, page: String(page) };
}

/** Validate the parsed file. An entry that cannot work is skipped with a
 *  warning; a file this caretaker cannot honour as a whole is `blocked`. */
export function parseExtensions(raw: unknown): PluginExtensions {
  if (!isRecord(raw)) return blockedExtensions(`${EXTENSIONS_REL} must hold a JSON object.`);
  if (raw.version !== 1) {
    return blockedExtensions(`Format version ${JSON.stringify(raw.version)} is not supported; this caretaker reads version 1.`);
  }
  const { requirements, blocked } = readRequirements(raw.requirements);
  if (blocked) return blockedExtensions(blocked);
  if (!isRecord(raw.extensions)) return blockedExtensions('"extensions" must be an object.');
  const points = raw.extensions;

  const warnings: string[] = Object.keys(points)
    .filter((key) => !POINTS.includes(key))
    .map((key) => `"${key}" is not an extension point of this caretaker.`);

  /** The good entries of one point; ids are unique within `taken`. */
  function read<T extends { id: string }>(point: string, parse: (entry: Entry) => T | string, taken: { id: string }[] = []): T[] {
    const entries = points[point] ?? [];
    if (!Array.isArray(entries)) {
      warnings.push(`"${point}" must be a list.`);
      return [];
    }
    const good: T[] = [];
    entries.forEach((entry: unknown, i) => {
      const spec = !isRecord(entry)
        ? 'must be an object.'
        : typeof entry.id !== 'string' || !ID.test(entry.id)
          ? 'needs an "id" of up to 31 lowercase letters, digits and dashes.'
          : [...taken, ...good].some((other) => other.id === entry.id)
            ? `repeats the id "${entry.id}".`
            : parse(entry as Entry);
      if (typeof spec === 'string') warnings.push(`${point}[${i}] ${spec}`);
      else good.push(spec);
    });
    return good;
  }

  const pages: PluginPageSpec[] = [];
  for (const point of PAGE_POINTS) pages.push(...read(point, (entry) => readPage(point, entry), pages));
  return settle({
    requirements,
    pages,
    selects: read('ui.composer', readSelect),
    tools: read('agent.tool', readTool),
    permissions: [],
    warnings,
  });
}

/** Drop what belongs to a page that is not there, and work out the permissions
 *  of the rest. */
function settle(found: PluginExtensions): PluginExtensions {
  const warnings = [...found.warnings];
  const withPage = <T extends { id: string; page: string }>(point: string, specs: T[]): T[] =>
    specs.filter((spec) => {
      const isThere = found.pages.some((p) => p.id === spec.page);
      if (!isThere) warnings.push(`${point} "${spec.id}" needs a "page": the id of a page of this plugin.`);
      return isThere;
    });
  const selects = withPage('ui.composer', found.selects);
  const tools = withPage('agent.tool', found.tools);
  const permissions = [...new Set<string>([...found.pages.flatMap((p) => p.permissions), ...(tools.length > 0 ? ['agent:tool'] : [])])];
  return { ...found, selects, tools, permissions, warnings };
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
    return blockedExtensions(`${EXTENSIONS_REL} is not valid JSON.`);
  }
  const found = parseExtensions(raw);
  const pages: PluginExtensions['pages'] = [];
  for (const page of found.pages) {
    const isFile = await stat(path.join(pluginRoot, page.entry)).then((s) => s.isFile(), () => false);
    if (isFile) pages.push(page);
    else found.warnings.push(`${page.point} "${page.id}": ${page.entry} does not exist.`);
  }
  return settle({ ...found, pages });
}

/** On, and asking for nothing the user has not approved. */
export function extensionsActive(plugin: PluginRecord): boolean {
  const { extensions, approvedPermissions } = plugin;
  if (!extensions || extensions.blocked || !approvedPermissions) return false;
  // A record from before this field existed stays off until its source is synced.
  return extensions.permissions?.every((p) => approvedPermissions.includes(p)) ?? false;
}
