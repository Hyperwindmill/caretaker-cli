import { useState } from 'react';
import type { ViewToHost, ModelsResult, RefreshOutcome, VoiceCatalogResult, AcpRegistryResult } from './bridge.js';
import type { CaretakerConfig, AgentConfig, PluginsFile, McpServerConfig } from 'caretaker-types';

import { GeneralTab } from './GeneralTab.js';
import { ProvidersTab } from './ProvidersTab.js';
import { ProjectsTabSettings } from './ProjectsTabSettings.js';
import { AgentsTab } from './AgentsTab.js';
import { PluginsTab } from './PluginsTab.js';
import { McpTab } from './McpTab.js';
import { ServicesTab } from './ServicesTab.js';
import { VoiceTab } from './VoiceTab.js';
import { SupervisorTab } from './SupervisorTab.js';
import { MemoryTab } from './MemoryTab.js';
import { DesktopTab } from './DesktopTab.js';
import { ApiAccessTab } from './ApiAccessTab.js';
import { OrchestrationTab } from './OrchestrationTab.js';
import { BackIcon } from './icons.js';
import { settingsTabs, type TabId } from './settings_tabs.js';
import { useTranslation } from 'react-i18next';

export type { TabId };

interface SettingsPanelProps {
  layout?: 'compact' | 'sidebar';
  /** Leaves out the tabs of what only a running web server does. */
  setup?: boolean;
  postMessage: (msg: ViewToHost) => void;
  settingsData: {
    config: CaretakerConfig;
    agents: AgentConfig[];
    pluginsFile: PluginsFile;
    mcpServersFile: { servers: McpServerConfig[] };
    availableTools: string[];
  } | null;
  modelsResult: ModelsResult | null;
  acpRegistry: AcpRegistryResult | null;
  acpInstall: { agentId: string; lines: string[]; result?: { ok: boolean; command?: string; args?: string[]; env?: Record<string, string>; error?: string } } | null;
  resetAcpInstall: () => void;
  sttCatalogResult: VoiceCatalogResult | null;
  ttsCatalogResult: VoiceCatalogResult | null;
  setModelsResult: (res: ModelsResult | null) => void;
  refreshingSourceId: string | null;
  refreshOutcome: RefreshOutcome | null;
  setRefreshOutcome: (out: RefreshOutcome | null) => void;
  mcpAuthOutcome: { serverId: string; ok: boolean; error?: string } | null;
  setMcpAuthOutcome: (out: { serverId: string; ok: boolean; error?: string } | null) => void;
  taskRuns?: Record<string, any[]>;
  onClose: () => void;
  /** A tab was chosen from the list. */
  onPickTab: () => void;
  initialTab?: TabId;
  /** Opens the form of a new project in this directory. */
  newProjectDir?: string;
  /** Opens the form of this agent. */
  editAgentId?: string;
  orchestrationPending?: number;
  /** Must be reference-stable (a state setter): the tab's refresh effect depends on it. */
  onOrchestrationPendingChange?: (count: number) => void;
}

export function SettingsPanel({
  layout = 'compact',
  setup = false,
  postMessage,
  settingsData,
  modelsResult,
  acpRegistry,
  acpInstall,
  resetAcpInstall,
  sttCatalogResult,
  ttsCatalogResult,
  setModelsResult,
  refreshingSourceId,
  refreshOutcome,
  setRefreshOutcome,
  mcpAuthOutcome,
  setMcpAuthOutcome,
  taskRuns = {},
  onClose,
  onPickTab,
  initialTab = 'providers',
  newProjectDir,
  editAgentId,
  orchestrationPending = 0,
  onOrchestrationPendingChange,
}: SettingsPanelProps) {
  const { t } = useTranslation();

  const [activeTab, setActiveTab] = useState<TabId>(initialTab);

  if (!settingsData) {
    return (
      <div className="settings-panel settings-panel--loading">
        <button className="settings-panel__back-btn" onClick={onClose}>
          <BackIcon size={14} /> {t('settings.back')}
        </button>
        <div className="settings-panel__loading-spinner">
          <div className="spinner"></div>
          <span>{t('settings.loading')}</span>
        </div>
      </div>
    );
  }

  const { config, agents, pluginsFile, mcpServersFile, availableTools } = settingsData;

  const renderTabContent = () => {
    switch (activeTab) {
      case 'general':
        return (
          <GeneralTab
            config={config}
            agents={agents}
            postMessage={postMessage}
            showNotifications={layout === 'sidebar' && !setup}
            onSave={(updatedConfig) => postMessage({ type: 'saveConfig', config: updatedConfig })}
          />
        );
      case 'providers':
        return (
          <ProvidersTab
            config={config}
            agents={agents}
            postMessage={postMessage}
            acpRegistry={acpRegistry}
            acpInstall={acpInstall}
            resetAcpInstall={resetAcpInstall}
          />
        );
      case 'projects':
        return (
          <ProjectsTabSettings
            newDir={newProjectDir}
            config={config}
            agents={agents}
            postMessage={postMessage}
          />
        );
      case 'agents':
        return (
          <AgentsTab
            config={config}
            agents={agents}
            pluginsFile={pluginsFile}
            mcpServersFile={mcpServersFile}
            availableTools={availableTools}
            modelsResult={modelsResult}
            setModelsResult={setModelsResult}
            postMessage={postMessage}
            showSupervisor={layout === 'sidebar' && !setup}
            showDocker={layout === 'sidebar'}
            editAgentId={editAgentId}
          />
        );
      case 'supervisor':
        return (
          <SupervisorTab
            config={config}
            agents={agents}
            onSave={(updatedConfig) => postMessage({ type: 'saveConfig', config: updatedConfig })}
          />
        );
      case 'plugins':
        return (
          <PluginsTab
            showExtensions={layout === 'sidebar'}
            pluginsFile={pluginsFile}
            refreshingSourceId={refreshingSourceId}
            refreshOutcome={refreshOutcome}
            setRefreshOutcome={setRefreshOutcome}
            postMessage={postMessage}
          />
        );
      case 'mcp':
        return (
          <McpTab
            mcpServersFile={mcpServersFile}
            mcpAuthOutcome={mcpAuthOutcome}
            setMcpAuthOutcome={setMcpAuthOutcome}
            postMessage={postMessage}
          />
        );

      case 'services':
        return (
          <ServicesTab
            config={config}
            agents={agents}
            postMessage={postMessage}
            taskRuns={taskRuns}
          />
        );

      case 'voice':
        return (
          <VoiceTab
            config={config}
            onSave={(updatedConfig) => postMessage({ type: 'saveConfig', config: updatedConfig })}
            postMessage={postMessage}
            sttCatalogResult={sttCatalogResult}
            ttsCatalogResult={ttsCatalogResult}
          />
        );

      case 'memory':
        return (
          <MemoryTab
            config={config}
            agents={agents}
            onSave={(updatedConfig) => postMessage({ type: 'saveConfig', config: updatedConfig })}
          />
        );

      case 'desktop':
        return (
          <DesktopTab
            config={config}
            agents={agents}
            onSave={(updatedConfig) => postMessage({ type: 'saveConfig', config: updatedConfig })}
          />
        );

      case 'api':
        return <ApiAccessTab />;

      case 'orchestration':
        return <OrchestrationTab onPendingChange={onOrchestrationPendingChange} />;
    }
  };

  return (
    <div className={`settings-panel${layout === 'sidebar' ? ' settings-panel--vertical' : ''}`}>
      <header className="settings-panel__header">
        {/* The sidebar layout has a persistent nav rail; only compact needs a way back. */}
        {layout !== 'sidebar' && (
          <button className="settings-panel__back-btn" onClick={onClose} title={t('settings.backTitle')}>
            <BackIcon size={14} /> {t('nav.chat')}
          </button>
        )}
        <h2 className="settings-panel__title">{t('settings.title')}</h2>
      </header>

      <nav className="settings-panel__tabs">
        {settingsTabs(setup ? 'compact' : layout).map((tab) => (
          <button
            key={tab.id}
            className={`settings-panel__tab-btn ${activeTab === tab.id ? 'settings-panel__tab-btn--active' : ''}`}
            onClick={() => {
              setActiveTab(tab.id);
              onPickTab();
            }}
          >
            <span>{t(`settings.tabs.${tab.id}`)}</span>
            {tab.id === 'orchestration' && orchestrationPending > 0 && (
              <span className="settings-panel__badge">{orchestrationPending}</span>
            )}
          </button>
        ))}
      </nav>


      <main className="settings-panel__content">
        {renderTabContent()}
      </main>
    </div>
  );
}
