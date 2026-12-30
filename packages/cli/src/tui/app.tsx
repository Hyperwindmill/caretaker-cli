import { fileURLToPath } from 'node:url';
import { useEffect, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import SelectInput from 'ink-select-input';
import Providers from './providers.js';
import Agents from './agents.js';
import Plugins from './plugins.js';
import McpServers from './mcp_servers.js';
import Logo from './logo.js';
import { firstUsableAgent } from '../cli/acp/setup.js';
import { loadConfig } from '../store/json.js';
import { cliVersion } from '../lib/version.js';
import { getLatestRelease, isNewer, managerForPath, updateCommand } from '../lib/update_check.js';

type View = 'menu' | 'providers' | 'agents' | 'plugins' | 'mcp';

/** `setup`: opened by `caretaker acp --setup`, to go back to the editor after. */
export default function App({ setup = false }: { setup?: boolean }) {
  const [view, setView] = useState<View>('menu');
  const [readyAgent, setReadyAgent] = useState<string>();
  const { exit } = useApp();
  const [updateLine, setUpdateLine] = useState<string | null>(null);

  // Update notice: never blocks the menu, swallows every failure.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if ((await loadConfig()).updateCheck === false) return;
        const latest = await getLatestRelease();
        const current = cliVersion();
        if (!cancelled && latest && isNewer(latest.version, current)) {
          // This module's own path tells which manager installed the running CLI.
          const command = updateCommand(managerForPath(fileURLToPath(import.meta.url)));
          setUpdateLine(`⬆ Caretaker ${latest.version} available (you have ${current}) — ${command}`);
        }
      } catch {
        /* no notice */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (setup && view === 'menu') void firstUsableAgent().then((a) => setReadyAgent(a?.name));
  }, [setup, view]);

  useInput((_input, key) => {
    if (!key.escape) return;
    if (view === 'menu') exit();
    // Sub-views handle their own ESC via onBack chains.
  });

  return (
    <Box flexDirection="column" padding={1}>
      <Box marginBottom={1} flexDirection="column">
        <Logo />
        {updateLine && (
          <Text color="yellow" dimColor>
            {updateLine}
          </Text>
        )}
      </Box>
      {view === 'menu' && (
        <Box flexDirection="column">
          {setup && (
            <Box marginBottom={1}>
              {readyAgent ? (
                <Text color="green">{`✓ Agent "${readyAgent}" is ready. Quit to go back to your editor.`}</Text>
              ) : (
                <Text>To chat in your editor, add a provider first, then an agent that uses it.</Text>
              )}
            </Box>
          )}
          <SelectInput
            initialIndex={setup ? 1 : 0}
            items={[
              { label: 'Agents', value: 'agents' },
              { label: 'Providers', value: 'providers' },
              { label: 'Plugins', value: 'plugins' },
              { label: 'MCP Servers', value: 'mcp' },
              { label: 'Quit', value: 'quit' },
            ]}
            onSelect={(item) => {
              if (item.value === 'quit') exit();
              else setView(item.value as View);
            }}
          />
          <Box marginTop={1}>
            <Text dimColor>(esc to quit)</Text>
          </Box>
        </Box>
      )}
      {view === 'providers' && <Providers onBack={() => setView('menu')} />}
      {view === 'agents' && <Agents onBack={() => setView('menu')} />}
      {view === 'plugins' && <Plugins onBack={() => setView('menu')} />}
      {view === 'mcp' && <McpServers onBack={() => setView('menu')} />}
    </Box>
  );
}
