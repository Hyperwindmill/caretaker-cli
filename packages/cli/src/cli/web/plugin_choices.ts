// What a new chat session starts with in the plugins' menus (`ui.composer`).
// The choice of an existing session is on its own meta record.

import { extensionsActive } from '../../plugins/extensions.js';
import { loadPlugins, loadUiState, saveUiState } from '../../store/json.js';

/** The agent's last choices; for a menu with `"remember": "all"`, the last one
 *  made with any agent. */
export async function startingPluginChoices(agentId: string | undefined): Promise<Record<string, string>> {
  const [{ plugins }, state] = await Promise.all([loadPlugins(), loadUiState()]);
  const choices = { ...(agentId ? state.agentPluginChoices?.[agentId] : undefined) };
  for (const plugin of plugins.filter(extensionsActive)) {
    for (const select of plugin.extensions!.selects) {
      const key = `${plugin.id}/${select.id}`;
      const last = state.pluginChoices?.[key];
      if (select.remember === 'all' && last !== undefined) choices[key] = last;
    }
  }
  return choices;
}

/** Kept both ways, so a plugin can change `remember` without losing them. */
export async function rememberPluginChoice(agentId: string | undefined, key: string, value: string): Promise<void> {
  const state = await loadUiState();
  state.pluginChoices = { ...state.pluginChoices, [key]: value };
  if (agentId) {
    const byAgent = state.agentPluginChoices ?? {};
    state.agentPluginChoices = { ...byAgent, [agentId]: { ...byAgent[agentId], [key]: value } };
  }
  await saveUiState(state);
}
