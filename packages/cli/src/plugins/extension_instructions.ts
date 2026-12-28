// What plugin pages with the `session:instructions` permission add to the
// system prompt. The view sends the text with each turn; here it is checked
// against what the user approved.

import type { PageInstructions } from 'webview-ui/bridge';
import { loadPlugins } from '../store/json.js';
import { extensionsActive } from './extensions.js';

export const MAX_INSTRUCTIONS = 20_000;

export async function pluginInstructionsBlock(given: PageInstructions[]): Promise<string> {
  if (given.length === 0) return '';
  const plugins = (await loadPlugins()).plugins.filter(extensionsActive);
  return plugins
    .flatMap((plugin) =>
      plugin.extensions!.pages
        .filter((page) => page.permissions.includes('session:instructions'))
        .map((page) => ({
          plugin: plugin.name,
          text: given.find((g) => g.page === `${plugin.id}/${page.id}`)?.text.trim().slice(0, MAX_INSTRUCTIONS),
        })),
    )
    .filter(({ text }) => text)
    .map(
      ({ plugin, text }) =>
        // An ACP agent keeps the blocks of earlier turns in its conversation.
        `<plugin-instructions plugin=${JSON.stringify(plugin)}>\nThe user turned this plugin on. Its instructions hold for this turn, in place of any it gave before.\n\n${text}\n</plugin-instructions>`,
    )
    .join('\n\n');
}
