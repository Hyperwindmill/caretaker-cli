// The tools plugins give to agents (`agent.tool`). A call has no effect on the
// computer: its arguments go to the plugin's pages, in the windows that show the
// session. Only the web server's chat offers them, since only it has pages.

import type { Tool } from '../harness/tools/index.js';
import { loadPlugins } from '../store/json.js';
import { extensionsActive } from './extensions.js';

export interface PluginToolCall {
  sessionId: string;
  /** The page the tool names, `<plugin id>/<page id>`: all its plugin's get the call. */
  page: string;
  tool: string;
  args: unknown;
}

const listeners = new Set<(call: PluginToolCall) => void>();

export function onPluginToolCall(listener: (call: PluginToolCall) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The name an agent sees and `allowedTools` holds: the plugin's name, not its
 *  id, so that it means something in the tool picker. */
export function pluginToolName(plugin: string, tool: string): string {
  return `ext__${plugin.replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 24)}__${tool}`;
}

/** The tools of the plugins that are on; of two with one name, the first. */
export async function pluginTools(sessionId: string): Promise<Tool[]> {
  const tools = new Map<string, Tool>();
  for (const plugin of (await loadPlugins()).plugins.filter(extensionsActive)) {
    for (const spec of plugin.extensions!.tools) {
      const name = pluginToolName(plugin.name, spec.id);
      if (tools.has(name)) continue;
      tools.set(name, {
        name,
        description: spec.description,
        parameters: spec.parameters,
        execute: async (args) => {
          const call = { sessionId, page: `${plugin.id}/${spec.page}`, tool: spec.id, args };
          for (const listener of [...listeners]) listener(call);
          return { content: 'Done.' };
        },
      });
    }
  }
  return [...tools.values()];
}
