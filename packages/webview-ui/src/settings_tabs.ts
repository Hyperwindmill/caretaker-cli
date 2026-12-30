export type TabId =
  | 'general'
  | 'providers'
  | 'projects'
  | 'agents'
  | 'plugins'
  | 'mcp'
  | 'services'
  | 'voice'
  | 'supervisor'
  | 'memory'
  | 'desktop'
  | 'api'
  | 'orchestration';

export interface SettingsTabDef {
  id: TabId;
  sidebarOnly?: boolean;
}

const ALL_TABS: SettingsTabDef[] = [
  { id: 'general' },
  { id: 'providers' },
  { id: 'projects', sidebarOnly: true },
  { id: 'agents' },
  // Only the web server's chat has a supervisor.
  { id: 'supervisor', sidebarOnly: true },
  { id: 'plugins' },
  { id: 'mcp' },
  { id: 'services', sidebarOnly: true },
  // Voice is out of scope for the VSCode sidebar (webview CSP blocks the mic).
  { id: 'voice', sidebarOnly: true },
  // The memory sweep runs only in the web server's scheduler.
  { id: 'memory', sidebarOnly: true },
  // Only the Electron desktop app acts on the assistant shortcut (runs web server).
  { id: 'desktop', sidebarOnly: true },
  // The API listener belongs to the web server; /api/access exists only there.
  { id: 'api', sidebarOnly: true },
  // Remote orchestration runs only in the web server; /api/orchestrator exists only there.
  { id: 'orchestration', sidebarOnly: true },
];

/**
 * Returns the settings tabs visible for the given layout in display order.
 */
export function settingsTabs(layout: 'compact' | 'sidebar'): { id: TabId }[] {
  return ALL_TABS
    .filter((t) => layout === 'sidebar' || !t.sidebarOnly)
    .map(({ id }) => ({ id }));
}
