// What `/name args` means in a chat box, shared by every chat surface (TUI,
// web/desktop, VSCode): the catalogue behind the autocomplete menu, and the
// expansion of what was typed into the text the model receives.

import { listActiveSkills, readActiveSkill } from '../plugins/loader.js';
import { loadAcpCommands } from '../harness/acp_commands.js';
import type { AgentConfig, ProviderConfig, SlashEntry } from '../types.js';
import { expandTemplate, listActiveCommands, parseSlashInvocation, resolveCommand } from './loader.js';

/** A skill's name comes from free text; what is typed after `/` has no spaces. */
const slashName = (skill: string) => skill.trim().replace(/\s+/g, '-');

/** The commands and skills of the agent's active plugins. A command hides a
 *  skill of the same name. caretaker's plugins do not apply to external agents,
 *  and `/name` is theirs to interpret: an ACP agent has the commands it last
 *  advertised in `dir`, or anywhere if it has never worked there; a claude-code one nothing. */
export async function listSlashEntries(
  agent: AgentConfig,
  provider: Pick<ProviderConfig, 'type' | 'name'>,
  dir?: string,
): Promise<SlashEntry[]> {
  if (provider.type === 'claude-code') return [];
  if (provider.type === 'acp') {
    return (
      (dir ? await loadAcpCommands(agent.id, provider.name, dir) : null) ??
      (await loadAcpCommands(agent.id, provider.name)) ??
      []
    );
  }
  const active = agent.plugins ?? [];
  const out: SlashEntry[] = (await listActiveCommands(active)).map((c) => ({
    kind: 'command',
    name: c.name,
    description: c.description,
    argumentHint: c.argumentHint,
    source: c.pluginName,
  }));
  const taken = new Set(out.map((e) => e.name));
  for (const s of await listActiveSkills(active)) {
    const name = slashName(s.name);
    if (taken.has(name)) continue;
    taken.add(name);
    out.push({ kind: 'skill', name, description: s.description || undefined, source: s.plugin });
  }
  return out;
}

/** The text to send to the model for `input`, or null when it is not an
 *  invocation of something this agent has: a path, a typo, or a command meant
 *  for an external agent. Such input is sent as typed. Throws when the skill
 *  exists but its file cannot be read. */
export async function expandSlashInput(
  input: string,
  agent: AgentConfig,
  provider: Pick<ProviderConfig, 'type' | 'name'>,
): Promise<string | null> {
  if (provider.type === 'claude-code' || provider.type === 'acp') return null;
  const slash = parseSlashInvocation(input);
  if (!slash) return null;
  const entry = (await listSlashEntries(agent, provider)).find((e) => e.name === slash.name);
  if (!entry) return null;
  const active = agent.plugins ?? [];

  if (entry.kind === 'command') {
    const cmd = await resolveCommand(entry.name, active);
    return cmd && expandTemplate(cmd.spec.body, slash.args, slash.raw);
  }
  const skill = (await listActiveSkills(active)).find((s) => slashName(s.name) === entry.name);
  const body = skill ? await readActiveSkill(skill.name, active) : null;
  if (body === null) throw new Error(`Skill "${entry.name}" could not be read.`);
  return expandSkill(entry.name, body, slash.raw.trim());
}

/** Only `$ARGUMENTS` is a placeholder in a skill: `$1` there is far more likely
 *  to be part of a shell snippet. Without it, the arguments follow the skill. */
export function expandSkill(name: string, body: string, args: string): string {
  const placed = body.replace(/\$ARGUMENTS\b/g, () => args);
  const text =
    `The user launched the skill "${name}". It is already loaded below, so do not call ` +
    `read_skill for it: follow its instructions now.\n\n<skill name="${name}">\n${placed.trim()}\n</skill>`;
  return args && placed === body ? `${text}\n\nThe user's request: ${args}` : text;
}

const COMPACT: SlashEntry = {
  kind: 'command',
  name: 'compact',
  description: 'Shorten the conversation for the model. You keep all of it.',
  argumentHint: '[what to keep]',
  source: 'caretaker',
};

/** `entries` with caretaker's own `/compact`, for the surfaces that do it. External
 *  agents have theirs, and a plugin's command or skill of that name wins. */
export const withCompact = (entries: SlashEntry[], provider: Pick<ProviderConfig, 'type'>): SlashEntry[] =>
  provider.type === 'claude-code' || provider.type === 'acp' || entries.some((e) => e.name === COMPACT.name)
    ? entries
    : [COMPACT, ...entries];

/** What to keep, when `input` is caretaker's own `/compact` ('' = nothing in
 *  particular); null for anything else. `entries` come from `withCompact`. */
export function compactRequest(input: string, entries: SlashEntry[]): string | null {
  const slash = parseSlashInvocation(input.trim());
  return slash?.name === COMPACT.name && entries.includes(COMPACT) ? slash.raw.trim() : null;
}

/** Entries matching what follows the `/`, best first: names that start with it,
 *  then names that contain it. (`webview-ui/src/slash_menu.ts` has the same rule:
 *  the view cannot import the CLI.) */
export function filterSlashEntries(entries: SlashEntry[], query: string): SlashEntry[] {
  const q = query.toLowerCase();
  const at = (e: SlashEntry) => e.name.toLowerCase().indexOf(q);
  return [...entries.filter((e) => at(e) === 0), ...entries.filter((e) => at(e) > 0)];
}
