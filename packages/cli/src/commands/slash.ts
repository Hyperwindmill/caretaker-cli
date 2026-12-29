// What `/name args` means in a chat box, shared by every chat surface (TUI,
// web/desktop, VSCode): the catalogue behind the autocomplete menu, and the
// expansion of what was typed into the text the model receives.

import { listActiveSkills, readActiveSkill } from '../plugins/loader.js';
import type { AgentConfig, ProviderConfig, SlashEntry } from '../types.js';
import { expandTemplate, listActiveCommands, parseSlashInvocation, resolveCommand } from './loader.js';

/** A skill's name comes from free text; what is typed after `/` has no spaces. */
const slashName = (skill: string) => skill.trim().replace(/\s+/g, '-');

/** The commands and skills of the agent's active plugins. A command hides a
 *  skill of the same name. Empty for claude-code and ACP agents: caretaker's
 *  plugins do not apply to them, and `/name` is theirs to interpret. */
export async function listSlashEntries(
  agent: AgentConfig,
  provider: Pick<ProviderConfig, 'type'>,
): Promise<SlashEntry[]> {
  if (provider.type === 'claude-code' || provider.type === 'acp') return [];
  const active = agent.plugins ?? [];
  const out: SlashEntry[] = (await listActiveCommands(active)).map((c) => ({
    kind: 'command',
    name: c.name,
    description: c.description,
    argumentHint: c.argumentHint,
    plugin: c.pluginName,
  }));
  const taken = new Set(out.map((e) => e.name));
  for (const s of await listActiveSkills(active)) {
    const name = slashName(s.name);
    if (taken.has(name)) continue;
    taken.add(name);
    out.push({ kind: 'skill', name, description: s.description || undefined, plugin: s.plugin });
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
  provider: Pick<ProviderConfig, 'type'>,
): Promise<string | null> {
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

/** Entries matching what follows the `/`, best first: names that start with it,
 *  then names that contain it. (`webview-ui/src/slash_menu.ts` has the same rule:
 *  the view cannot import the CLI.) */
export function filterSlashEntries(entries: SlashEntry[], query: string): SlashEntry[] {
  const q = query.toLowerCase();
  const at = (e: SlashEntry) => e.name.toLowerCase().indexOf(q);
  return [...entries.filter((e) => at(e) === 0), ...entries.filter((e) => at(e) > 0)];
}
