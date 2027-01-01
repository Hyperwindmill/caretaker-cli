import { useEffect, useState } from 'react';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { watch, existsSync } from 'node:fs';
import { Box, Text, useInput } from 'ink';
import SelectInput from 'ink-select-input';
import TextInput from 'ink-text-input';
import { loadAgents, loadConfig, saveAgents, dataDir } from '../store/json.js';
import { fetchProviderModels } from '../harness/models.js';
import { tools as toolRegistry } from '../harness/tools/instance.js';
import type { Tool } from '../harness/tools/index.js';
import { listPlugins as listDiscoveredPlugins } from '../plugins/source_manager.js';
import { listMcpServers, listMcpServerTools } from '../mcp/server_manager.js';
import {
  exclusiveServerEntries,
  isEntryOf,
  mountedServers,
  mcpWildcard,
} from '../agents/mcp_policy.js';
import type { McpServerConfig, PluginRecord } from '../types.js';
import { deleteSession, listForAgent, type SessionListEntry } from '../session/store.js';
import type { SessionMetaRecord } from '../session/types.js';
import ChatScreen from './chat.js';
import {
  applyToolState,
  cycleToolState,
  formatToolsForDetail,
  getToolState,
} from './tool_picker_state.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

type Mode =
  | 'list'
  | 'detail'
  | 'create'
  | 'edit'
  | 'delete'
  | 'chat'
  | 'past-chats'
  | 'session-detail'
  | 'session-delete';

export default function Agents({ onBack }: { onBack: () => void }) {
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<Mode>('list');
  const [selected, setSelected] = useState<AgentConfig | null>(null);
  const [pastSessions, setPastSessions] = useState<SessionListEntry[]>([]);
  const [selectedSession, setSelectedSession] = useState<SessionMetaRecord | null>(null);

  useEffect(() => {
    let watcher: ReturnType<typeof watch> | null = null;

    const loadInitial = async () => {
      const [a, c] = await Promise.all([loadAgents(), loadConfig()]);
      setAgents(a);
      setProviders(c.providers);
      setLoaded(true);
    };

    void loadInitial();

    // Set up file watcher to refresh agents when edited from another surface
    const dir = dataDir();
    if (existsSync(dir)) {
      watcher = watch(dir, (eventType, filename) => {
        if (filename === 'agents.json') {
          void (async () => {
            const [a, c] = await Promise.all([loadAgents(), loadConfig()]);
            setAgents((prevAgents) => {
              // If selected agent was modified, update it in-place
              if (selected) {
                const fresh = a.find((x) => x.id === selected.id);
                if (fresh) {
                  // Update selected with fresh data if workingDir or other runtime fields changed
                  setSelected({ ...fresh });
                }
              }
              return a;
            });
            setProviders(c.providers);
          })();
        }
      });
    }

    return () => {
      watcher?.close();
    };
  }, []);

  // Refresh past-chats list whenever we enter or return to the agent detail.
  const selectedId = selected?.id;
  useEffect(() => {
    if (mode === 'detail' && selectedId) {
      void listForAgent(selectedId).then(setPastSessions);
    }
  }, [mode, selectedId]);

  useInput((_input, key) => {
    if (!key.escape) return;
    if (mode === 'list') onBack();
    else if (mode === 'detail') setMode('list');
    else if (mode === 'delete') setMode('detail');
    else if (mode === 'past-chats') setMode('detail');
    else if (mode === 'session-detail') {
      setSelectedSession(null);
      setMode('past-chats');
    } else if (mode === 'session-delete') setMode('session-detail');
    // create/edit: AgentForm; chat: ChatScreen — both have their own ESC.
  });

  if (!loaded) return <Text dimColor>loading…</Text>;

  if (mode === 'create' || mode === 'edit') {
    if (providers.length === 0) {
      return (
        <Box flexDirection="column">
          <Text color="yellow">No providers configured. Create a provider first.</Text>
          <Box marginTop={1}>
            <SelectInput
              items={[{ label: '← Back', value: 'back' }]}
              onSelect={() => setMode('list')}
            />
          </Box>
        </Box>
      );
    }
    const isEdit = mode === 'edit';
    return (
      <AgentForm
        providers={providers}
        existingNames={agents.filter((a) => a.id !== selected?.id).map((a) => a.name)}
        initial={isEdit ? (selected ?? undefined) : undefined}
        onCancel={() => setMode(isEdit ? 'detail' : 'list')}
        onSave={async (a) => {
          let next: AgentConfig[];
          if (isEdit) {
            next = agents.map((x) => (x.id === a.id ? a : x));
          } else {
            next = [...agents, a];
          }
          await saveAgents(next);
          setAgents(next);
          if (isEdit) {
            setSelected(a);
            setMode('detail');
          } else {
            setMode('list');
          }
        }}
      />
    );
  }

  if (mode === 'chat' && selected) {
    const provider = providers.find((p) => p.name === selected.provider);
    if (!provider) {
      return (
        <Box flexDirection="column">
          <Text color="red">Provider "{selected.provider}" not found.</Text>
          <Box marginTop={1}>
            <SelectInput
              items={[{ label: '← Back', value: 'back' }]}
              onSelect={() => setMode('detail')}
            />
          </Box>
        </Box>
      );
    }
    return (
      <ChatScreen
        agent={selected}
        provider={provider}
        initialSession={selectedSession}
        onBack={() => {
          const cameFromPast = !!selectedSession;
          setSelectedSession(null);
          if (cameFromPast) {
            setMode('past-chats');
            void listForAgent(selected.id).then(setPastSessions);
          } else {
            setMode('detail');
          }
        }}
      />
    );
  }

  if (mode === 'session-detail' && selected && selectedSession) {
    const entry = pastSessions.find((e) => e.meta.id === selectedSession.id);
    return (
      <Box flexDirection="column">
        <Text bold>{selectedSession.title}</Text>
        {entry && <Text dimColor>last updated {formatRelative(entry.updatedAt)}</Text>}
        <Box marginTop={1}>
          <SelectInput
            items={[
              { label: 'Load', value: 'load' },
              { label: 'Delete', value: 'delete' },
              { label: '← Back', value: 'back' },
            ]}
            onSelect={(item) => {
              if (item.value === 'load') return setMode('chat');
              if (item.value === 'delete') return setMode('session-delete');
              setSelectedSession(null);
              setMode('past-chats');
            }}
          />
        </Box>
      </Box>
    );
  }

  if (mode === 'session-delete' && selected && selectedSession) {
    const targetId = selectedSession.id;
    const targetAgentId = selectedSession.agentId;
    return (
      <Box flexDirection="column">
        <Text>Delete chat "{selectedSession.title}"?</Text>
        <Box marginTop={1}>
          <SelectInput
            items={[
              { label: 'No, cancel', value: 'no' },
              { label: 'Yes, delete', value: 'yes' },
            ]}
            onSelect={async (item) => {
              if (item.value === 'no') return setMode('session-detail');
              await deleteSession(targetAgentId, targetId);
              const fresh = await listForAgent(selected.id);
              setPastSessions(fresh);
              setSelectedSession(null);
              setMode(fresh.length > 0 ? 'past-chats' : 'detail');
            }}
          />
        </Box>
      </Box>
    );
  }

  if (mode === 'past-chats' && selected) {
    if (pastSessions.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No past chats for "{selected.name}".</Text>
          <Box marginTop={1}>
            <SelectInput
              items={[{ label: '← Back', value: 'back' }]}
              onSelect={() => setMode('detail')}
            />
          </Box>
        </Box>
      );
    }
    return (
      <Box flexDirection="column">
        <Text bold>
          Past chats — {selected.name} ({pastSessions.length})
        </Text>
        <Box marginTop={1}>
          <SelectInput
            items={[
              ...pastSessions.map((s) => ({
                label: `${s.meta.title}  —  ${formatRelative(s.updatedAt)}`,
                value: `s:${s.meta.id}`,
              })),
              { label: '← Back', value: '__back__' },
            ]}
            onSelect={(item) => {
              if (item.value === '__back__') return setMode('detail');
              const id = item.value.replace(/^s:/, '');
              const entry = pastSessions.find((x) => x.meta.id === id);
              if (entry) {
                setSelectedSession(entry.meta);
                setMode('session-detail');
              }
            }}
          />
        </Box>
        <Box marginTop={1}>
          <Text dimColor>(esc to go back)</Text>
        </Box>
      </Box>
    );
  }

  if (mode === 'delete' && selected) {
    return (
      <Box flexDirection="column">
        <Text>Delete agent "{selected.name}"?</Text>
        <Box marginTop={1}>
          <SelectInput
            items={[
              { label: 'No, cancel', value: 'no' },
              { label: 'Yes, delete', value: 'yes' },
            ]}
            onSelect={async (item) => {
              if (item.value === 'no') return setMode('detail');
              const next = agents.filter((x) => x.id !== selected.id);
              await saveAgents(next);
              setAgents(next);
              setSelected(null);
              setMode('list');
            }}
          />
        </Box>
      </Box>
    );
  }

  if (mode === 'detail' && selected) {
    const managed = !!selected.pluginId;
    const providerType = providers.find((p) => p.name === selected.provider)?.type ?? 'openai';
    const isClaudeCode = providerType === 'claude-code';
    const isAcp = providerType === 'acp';
    return (
      <Box flexDirection="column">
        <Text bold>{selected.name}</Text>
        {managed && (
          <Text color="cyan">
            [managed by plugin · name + system prompt come from the manifest]
          </Text>
        )}
        <Text>provider: {selected.provider}</Text>
        <Text>model: {selected.model}</Text>
        {isClaudeCode ? (
          <>
            <Text>permissionMode: {selected.permissionMode || 'Auto (Claude Code default)'}</Text>
            <Text>strictMcp: {selected.strictMcp ? 'on' : 'off (merge ~/.claude MCP)'}</Text>
          </>
        ) : isAcp ? (
          <>
            <Text>acpMode: {selected.acpMode || '(none)'}</Text>
            <Text dimColor>ACP agent — tools and permissions are the agent's own</Text>
          </>
        ) : (
          <>
            <Text>maxTurns: {selected.maxTurns === 0 ? 'unlimited' : selected.maxTurns}</Text>
            <Text>
              tools:{' '}
              {selected.allowedTools.length === 0
                ? '(none)'
                : formatToolsForDetail(selected.allowedTools, selected.confirmTools ?? [])}
            </Text>
            <Text>
              plugins:{' '}
              {(selected.plugins ?? []).length === 0 ? '(none)' : selected.plugins!.join(', ')}
            </Text>
          </>
        )}
        <Text>
          mcp: {(selected.mcpServers ?? []).length === 0 ? '(none)' : selected.mcpServers!.length}{' '}
          server(s)
        </Text>
        <Text>folder: {selected.workingDir || '(cwd)'}</Text>
        <Box marginTop={1} flexDirection="column">
          <Text dimColor>system prompt:</Text>
          <Text>{selected.systemPrompt || '(empty)'}</Text>
        </Box>
        <Box marginTop={1}>
          <SelectInput
            items={[
              { label: 'New chat', value: 'new-chat' },
              ...(pastSessions.length > 0
                ? [{ label: `Past chats (${pastSessions.length})`, value: 'past-chats' }]
                : []),
              { label: 'Edit', value: 'edit' },
              ...(managed ? [] : [{ label: 'Delete', value: 'delete' }]),
              { label: '← Back', value: 'back' },
            ]}
            onSelect={(item) => {
              if (item.value === 'new-chat') {
                setSelectedSession(null);
                return setMode('chat');
              }
              if (item.value === 'past-chats') return setMode('past-chats');
              if (item.value === 'edit') return setMode('edit');
              if (item.value === 'delete') return setMode('delete');
              setMode('list');
            }}
          />
        </Box>
        <Box marginTop={1}>
          <Text dimColor>(esc to go back)</Text>
        </Box>
      </Box>
    );
  }

  const items = [
    ...agents.map((a) => {
      const flag = a.pluginId ? ' [managed]' : '';
      return {
        label: `${a.name}  —  ${a.model} via ${a.provider}${flag}`,
        value: `a:${a.id}`,
      };
    }),
    { label: '+ Create new', value: '__new__' },
    { label: '← Back', value: '__back__' },
  ];

  return (
    <Box flexDirection="column">
      <Text bold>Agents ({agents.length})</Text>
      <Box marginTop={1}>
        <SelectInput
          items={items}
          onSelect={(item) => {
            if (item.value === '__back__') return onBack();
            if (item.value === '__new__') return setMode('create');
            const id = item.value.replace(/^a:/, '');
            const a = agents.find((x) => x.id === id);
            if (a) {
              setSelected(a);
              setMode('detail');
            }
          }}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>(esc to go back)</Text>
      </Box>
    </Box>
  );
}

type FormStep =
  | 'name'
  | 'provider'
  | 'model'
  | 'systemPrompt'
  | 'tools'
  | 'plugins'
  | 'mcpServers'
  | 'mcpTools'
  | 'workingDir'
  | 'maxTurns'
  | 'permissionMode'
  | 'strictMcp'
  | 'acpMode';

const CLAUDE_CODE_PERMISSION_MODES = [
  'acceptEdits',
  'auto',
  'bypassPermissions',
  'manual',
  'dontAsk',
  'plan',
] as const;

const NAMESPACE_DESCRIPTIONS: Record<string, string> = {
  mcp__task__: 'Manage autonomous tasks & checklists',
  mcp__email__: 'List the configured email accounts and send mail',
};

/** The picker's tool list: one synthetic entry per `mcp__<ns>__` namespace in
 *  place of its individual tools, everything else as-is. Hidden tools
 *  (memory_read) are harness infrastructure, auto-included by
 *  resolveAgentTools behind their own gate — never a picker choice. */
function namespacedToolList(allTools: Tool[]): Tool[] {
  const tools = allTools.filter((t) => !t.hidden);
  const namespaces = [
    ...new Set(
      tools.map((t) => /^mcp__[a-z]+__/.exec(t.name)?.[0]).filter((p): p is string => !!p),
    ),
  ];
  return [
    ...tools.filter((t) => !namespaces.some((p) => t.name.startsWith(p))),
    ...namespaces.map((p) => ({
      name: `${p}*`,
      description: `${NAMESPACE_DESCRIPTIONS[p] ?? p} (enables all ${p}* tools)`,
      parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: '' }),
    })),
  ];
}

// Computes the step sequence for a given form flavor, so the external-runner
// branching (claude-code, acp: skip tools/plugins/maxTurns; claude-code adds
// permissionMode/strictMcp) lives in one place instead of scattered across
// every transition.
function stepSequence(
  managed: boolean,
  flavor: NonNullable<ProviderConfig['type']>,
): FormStep[] {
  const seq: FormStep[] = [];
  if (!managed) seq.push('name');
  seq.push('provider', 'model');
  if (!managed) seq.push('systemPrompt');
  if (flavor === 'claude-code') {
    seq.push('mcpServers', 'workingDir', 'permissionMode', 'strictMcp');
  } else if (flavor === 'acp') {
    // acp agents own their tools/permissions; acpMode is the last step.
    seq.push('mcpServers', 'workingDir', 'acpMode');
  } else {
    // Native agents pick MCP server tools per tool (mcpTools); mounted
    // servers are derived from that choice on save.
    seq.push('tools', 'plugins', 'mcpTools', 'workingDir', 'maxTurns');
  }
  return seq;
}

function AgentForm({
  providers,
  existingNames,
  initial,
  onSave,
  onCancel,
}: {
  providers: ProviderConfig[];
  existingNames: string[];
  initial?: AgentConfig;
  onSave: (a: AgentConfig) => void | Promise<void>;
  onCancel: () => void;
}) {
  const isEdit = !!initial;
  const managed = !!initial?.pluginId;
  // Managed agents: skip the name step (locked to manifest) and start at
  // provider. systemPrompt is locked too — handled in advance() below.
  const [step, setStep] = useState<FormStep>(managed ? 'provider' : 'name');
  const [name, setName] = useState(initial?.name ?? '');
  const [provider, setProvider] = useState(initial?.provider ?? '');
  const providerType = providers.find((p) => p.name === provider)?.type ?? 'openai';
  const isClaudeCode = providerType === 'claude-code';
  const isAcp = providerType === 'acp';
  const isExternalRunner = isClaudeCode || isAcp;
  const [model, setModel] = useState(initial?.model ?? '');
  const [systemPrompt, setSystemPrompt] = useState(initial?.systemPrompt ?? '');
  const [permissionMode, setPermissionMode] = useState(initial?.permissionMode ?? '');
  const [strictMcp, setStrictMcp] = useState(initial?.strictMcp ?? false);
  const [acpMode, setAcpMode] = useState(initial?.acpMode ?? '');
  // The picker offers one entry per `mcp__<ns>__` namespace (task, email, …),
  // not the individual tools, so a stored per-tool selection is collapsed onto
  // the wildcard. resolveAgentTools expands it back at run time.
  const normalizeTools = (tools: string[]): string[] => {
    const wildcards = new Set<string>();
    const rest = tools.filter((t) => {
      const ns = /^mcp__[a-z]+__/.exec(t);
      if (!ns || t.endsWith('*')) return !ns;
      wildcards.add(`${ns[0]}*`);
      return false;
    });
    // Builtin namespaces only: an MCP server wildcard (`mcp__<uuid>__*`) is
    // already in `rest`.
    for (const t of tools) if (/^mcp__[a-z]+__\*$/.test(t)) wildcards.add(t);
    return [...rest, ...wildcards];
  };

  const [allowedTools, setAllowedTools] = useState<string[]>(
    normalizeTools(initial?.allowedTools ?? []),
  );
  const [confirmTools, setConfirmTools] = useState<string[]>(
    normalizeTools(initial?.confirmTools ?? []),
  );
  const [activePlugins, setActivePlugins] = useState<string[]>(initial?.plugins ?? []);
  const [discoveredPlugins, setDiscoveredPlugins] = useState<PluginRecord[]>([]);
  const [activeMcp, setActiveMcp] = useState<string[]>(initial?.mcpServers ?? []);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  // Native agents: picker rows for every enabled server's wildcard and tools,
  // listed live when the mcpTools step opens (null until then).
  const [mcpToolRows, setMcpToolRows] = useState<Tool[] | null>(null);
  const enabledServers = mcpServers.filter((s) => s.enabled);
  const [workingDir, setWorkingDir] = useState(initial?.workingDir ?? '');
  const [maxTurns, setMaxTurns] = useState(String(initial?.maxTurns ?? 30));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listDiscoveredPlugins().then(setDiscoveredPlugins);
    void listMcpServers().then(setMcpServers);
  }, []);

  useInput((_input, key) => {
    if (key.escape) onCancel();
  });

  useEffect(() => {
    if (step !== 'mcpTools' || mcpToolRows !== null) return;
    const row = (name: string, description: string): Tool => ({
      name,
      description,
      parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: '' }),
    });
    void (async () => {
      const rows: Tool[] = [];
      for (const s of enabledServers) {
        try {
          const tools = await listMcpServerTools(s.id);
          rows.push(row(mcpWildcard(s.id), `All tools — ${s.name}`));
          for (const t of tools) rows.push(row(`mcp__${s.id}__${t.name}`, t.description ?? s.name));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          rows.push(row(mcpWildcard(s.id), `All tools — ${s.name} (could not list tools: ${msg})`));
          // Entries already configured stay listed so they can be switched off.
          for (const e of allowedTools) {
            if (isEntryOf(e, s.id) && e !== mcpWildcard(s.id)) rows.push(row(e, s.name));
          }
        }
      }
      setMcpToolRows(rows);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, mcpToolRows]);

  // Step sequence computed as a filtered array (rather than scattering
  // provider-type conditionals across every transition): external runners skip
  // tools/plugins/maxTurns; claude-code gets a permissionMode step instead.
  const steps = stepSequence(managed, providerType);
  const nextAfter = (s: FormStep): FormStep => {
    const idx = steps.indexOf(s);
    return idx >= 0 && idx + 1 < steps.length ? steps[idx + 1] : s;
  };

  const finalize = (
    n: number,
    permissionModeOverride?: string,
    strictMcpOverride?: boolean,
    acpModeOverride?: string,
  ) => {
    const pm = permissionModeOverride ?? permissionMode;
    const sm = strictMcpOverride ?? strictMcp;
    const am = acpModeOverride ?? acpMode;
    // Native: mounted servers follow the tool picker. External runners keep
    // the server list they picked and drop the entries of unmounted servers.
    const unmounted = mcpServers.map((s) => s.id).filter((id) => !activeMcp.includes(id));
    const dropUnmounted = (list: string[]) =>
      list.filter((e) => !unmounted.some((id) => isEntryOf(e, id)));
    const toolFields = isExternalRunner
      ? {
          allowedTools: dropUnmounted(allowedTools),
          confirmTools: dropUnmounted(confirmTools),
          mcpServers: activeMcp,
        }
      : {
          allowedTools,
          confirmTools,
          mcpServers: mountedServers(
            allowedTools,
            enabledServers.map((s) => s.id),
            activeMcp,
          ),
        };
    const a: AgentConfig = {
      id: initial?.id ?? randomUUID(),
      name: name.trim(),
      systemPrompt: systemPrompt.trim(),
      provider,
      model: model.trim(),
      allowedTools: toolFields.allowedTools,
      maxTurns: n,
      ...(toolFields.confirmTools.length > 0 ? { confirmTools: toolFields.confirmTools } : {}),
      ...(activePlugins.length > 0 ? { plugins: activePlugins } : {}),
      ...(toolFields.mcpServers.length > 0 ? { mcpServers: toolFields.mcpServers } : {}),
      ...(workingDir.trim() ? { workingDir: workingDir.trim() } : {}),
      ...(isClaudeCode && pm ? { permissionMode: pm } : {}),
      ...(isClaudeCode && sm ? { strictMcp: true } : {}),
      ...(isAcp && am.trim() ? { acpMode: am.trim() } : {}),
      // Chosen in the web GUI: this form does not show them.
      ...(initial?.reasoning ? { reasoning: initial.reasoning } : {}),
      ...(initial?.supervisor ? { supervisor: initial.supervisor } : {}),
      ...(initial?.chatDocker ? { chatDocker: initial.chatDocker } : {}),
      ...(initial?.compaction ? { compaction: initial.compaction } : {}),
      // Preserve plugin-managed origin tags so the next sync recognizes
      // this row instead of orphaning it.
      ...(initial?.pluginId ? { pluginId: initial.pluginId } : {}),
      ...(initial?.pluginScopedName ? { pluginScopedName: initial.pluginScopedName } : {}),
    };
    void onSave(a);
  };

  const advance = () => {
    if (step === 'name') {
      const v = name.trim();
      if (!v) return setError('name is required');
      if (existingNames.includes(v)) return setError('name already exists');
      setError(null);
      setStep(nextAfter('name'));
    } else if (step === 'systemPrompt') {
      setError(null);
      setStep(nextAfter('systemPrompt'));
    } else if (step === 'tools') {
      setError(null);
      setStep(nextAfter('tools'));
    } else if (step === 'plugins') {
      setError(null);
      setStep(nextAfter('plugins'));
    } else if (step === 'mcpServers') {
      setError(null);
      setStep(nextAfter('mcpServers'));
    } else if (step === 'mcpTools') {
      setError(null);
      setStep(nextAfter('mcpTools'));
    } else if (step === 'workingDir') {
      const v = workingDir.trim();
      if (v && !isAbsolute(v))
        return setError('the folder must be an absolute path (or empty for cwd)');
      setError(null);
      if (steps[steps.length - 1] === 'workingDir') {
        // acp flavor: workingDir is the last step — no maxTurns to collect.
        const n = Number.parseInt(maxTurns.trim(), 10);
        finalize(Number.isFinite(n) && n >= 0 ? n : 30);
        return;
      }
      setStep(nextAfter('workingDir'));
    } else if (step === 'acpMode') {
      const n = Number.parseInt(maxTurns.trim(), 10);
      finalize(Number.isFinite(n) && n >= 0 ? n : 30);
    } else if (step === 'maxTurns') {
      const n = Number.parseInt(maxTurns.trim(), 10);
      if (!Number.isFinite(n) || n < 0)
        return setError('maxTurns must be a non-negative integer (0 = unlimited)');
      finalize(n);
    }
  };

  const providerInitialIndex = Math.max(
    0,
    providers.findIndex((p) => p.name === provider),
  );

  return (
    <Box flexDirection="column">
      <Text bold>{isEdit ? `Edit agent "${initial!.name}"` : 'New agent'}</Text>

      <Box marginTop={1}>
        <Text>name: </Text>
        {managed ? (
          <Text>
            <Text>{name}</Text>
            <Text dimColor>{'  (managed by plugin)'}</Text>
          </Text>
        ) : step === 'name' ? (
          <TextInput value={name} onChange={setName} onSubmit={advance} />
        ) : (
          <Text>{name}</Text>
        )}
      </Box>

      <Box>
        <Text>provider: </Text>
        {step === 'provider' ? (
          <Box flexDirection="column">
            <SelectInput
              items={providers.map((p) => ({ label: p.name, value: p.name }))}
              initialIndex={providerInitialIndex}
              onSelect={(item) => {
                setProvider(item.value);
                setStep('model');
              }}
            />
          </Box>
        ) : step === 'name' ? (
          <Text dimColor>(pending)</Text>
        ) : (
          <Text>{provider}</Text>
        )}
      </Box>

      <Box>
        <Text>model: </Text>
        {step === 'model' ? (
          <ModelStep
            provider={providers.find((p) => p.name === provider)!}
            initialModel={model || undefined}
            onPick={(id) => {
              setModel(id);
              setError(null);
              setStep(nextAfter('model'));
            }}
          />
        ) : ['name', 'provider'].includes(step) ? (
          <Text dimColor>(pending)</Text>
        ) : (
          <Text>{model}</Text>
        )}
      </Box>

      <Box>
        <Text>prompt: </Text>
        {managed ? (
          <Text>
            <Text>
              {(systemPrompt || '(empty)').slice(0, 80)}
              {systemPrompt.length > 80 ? '…' : ''}
            </Text>
            <Text dimColor>{'  (managed by plugin)'}</Text>
          </Text>
        ) : step === 'systemPrompt' ? (
          <TextInput
            value={systemPrompt}
            onChange={setSystemPrompt}
            onSubmit={advance}
            placeholder={isEdit ? '(enter to keep current)' : '(optional system prompt)'}
          />
        ) : ['name', 'provider', 'model'].includes(step) ? (
          <Text dimColor>(pending)</Text>
        ) : (
          <Text>{systemPrompt || '(empty)'}</Text>
        )}
      </Box>

      {!isExternalRunner && (
        <Box flexDirection="column">
          <Text>tools:</Text>
          {step === 'tools' ? (
            <ToolPicker
              tools={namespacedToolList(toolRegistry.list())}
              allowed={allowedTools}
              confirm={confirmTools}
              onChange={(a, c) => {
                setAllowedTools(a);
                setConfirmTools(c);
              }}
              onSubmit={advance}
            />
          ) : ['name', 'provider', 'model', 'systemPrompt'].includes(step) ? (
            <Text dimColor> (pending)</Text>
          ) : (
            <Text>{`  ${allowedTools.length === 0 ? '(none)' : formatToolsForDetail(allowedTools, confirmTools)}`}</Text>
          )}
        </Box>
      )}

      {!isExternalRunner && (
        <Box flexDirection="column">
          <Text>plugins:</Text>
          {step === 'plugins' ? (
            <PluginPicker
              plugins={discoveredPlugins}
              value={activePlugins}
              onChange={setActivePlugins}
              onSubmit={advance}
            />
          ) : ['name', 'provider', 'model', 'systemPrompt', 'tools'].includes(step) ? (
            <Text dimColor> (pending)</Text>
          ) : (
            <Text>{`  ${activePlugins.length === 0 ? '(none)' : activePlugins.join(', ')}`}</Text>
          )}
        </Box>
      )}

      {!isExternalRunner && (
        <Box flexDirection="column">
          <Text>mcp tools:</Text>
          {step === 'mcpTools' ? (
            mcpToolRows === null ? (
              <Text dimColor> (listing MCP server tools…)</Text>
            ) : (
              <ToolPicker
                tools={mcpToolRows}
                allowed={allowedTools}
                confirm={confirmTools}
                onChange={(a, c) => {
                  const next = exclusiveServerEntries(allowedTools, a);
                  setAllowedTools(next);
                  setConfirmTools(c.filter((x) => next.includes(x)));
                }}
                onSubmit={advance}
              />
            )
          ) : ['name', 'provider', 'model', 'systemPrompt', 'tools', 'plugins'].includes(step) ? (
            <Text dimColor> (pending)</Text>
          ) : (
            <Text>
              {`  ${
                mountedServers(
                  allowedTools,
                  enabledServers.map((s) => s.id),
                  activeMcp,
                )
                  .map((id) => mcpServers.find((s) => s.id === id)?.name ?? id)
                  .join(', ') || '(none)'
              }`}
            </Text>
          )}
        </Box>
      )}

      {isExternalRunner && (
        <Box flexDirection="column">
          <Text>mcp:</Text>
          {step === 'mcpServers' ? (
            <McpPicker
              servers={mcpServers}
              value={activeMcp}
              onChange={setActiveMcp}
              onSubmit={advance}
            />
          ) : ['name', 'provider', 'model', 'systemPrompt', 'tools', 'plugins'].includes(step) ? (
            <Text dimColor> (pending)</Text>
          ) : (
            <Text>
              {`  ${
                activeMcp.length === 0
                  ? '(none)'
                  : activeMcp
                      .map((id) => mcpServers.find((s) => s.id === id)?.name ?? id)
                      .join(', ')
              }`}
            </Text>
          )}
        </Box>
      )}

      <Box>
        <Text>folder: </Text>
        {step === 'workingDir' ? (
          <TextInput
            value={workingDir}
            onChange={setWorkingDir}
            onSubmit={advance}
            placeholder="(absolute path: the agent's own files, and where it works by default; empty = cwd)"
          />
        ) : [
            'name',
            'provider',
            'model',
            'systemPrompt',
            'tools',
            'plugins',
            'mcpServers',
          ].includes(step) ? (
          <Text dimColor>(pending)</Text>
        ) : (
          <Text>{workingDir.trim() || '(cwd)'}</Text>
        )}
      </Box>

      {!isExternalRunner && (
        <Box>
          <Text>maxTurns: </Text>
          {step === 'maxTurns' ? (
            <TextInput
              value={maxTurns}
              onChange={setMaxTurns}
              onSubmit={advance}
              placeholder="0 = unlimited"
            />
          ) : (
            <Text dimColor>(pending)</Text>
          )}
        </Box>
      )}

      {isClaudeCode && (
        <Box flexDirection="column">
          <Text>permissionMode: </Text>
          {step === 'permissionMode' ? (
            <SelectInput
              items={[
                { label: 'Auto (Claude Code default)', value: '' },
                ...CLAUDE_CODE_PERMISSION_MODES.map((m) => ({ label: m, value: m })),
              ]}
              initialIndex={
                permissionMode
                  ? Math.max(
                      0,
                      CLAUDE_CODE_PERMISSION_MODES.indexOf(
                        permissionMode as (typeof CLAUDE_CODE_PERMISSION_MODES)[number],
                      ) + 1,
                    )
                  : 0
              }
              onSelect={(item) => {
                setPermissionMode(item.value);
                setError(null);
                setStep('strictMcp');
              }}
            />
          ) : ['name', 'provider', 'model', 'systemPrompt', 'mcpServers', 'workingDir'].includes(
              step,
            ) ? (
            <Text dimColor>(pending)</Text>
          ) : (
            <Text>{permissionMode || 'Auto (Claude Code default)'}</Text>
          )}
          <Text dimColor>
            Uses your local Claude Code session; Anthropic may bill programmatic use as extra usage.
          </Text>
        </Box>
      )}

      {isClaudeCode && (
        <Box flexDirection="column">
          <Text>strictMcp: </Text>
          {step === 'strictMcp' ? (
            <SelectInput
              items={[
                { label: 'off — merge your ~/.claude MCP servers (default)', value: 'off' },
                { label: 'on — use only caretaker servers (--strict-mcp-config)', value: 'on' },
              ]}
              initialIndex={strictMcp ? 1 : 0}
              onSelect={(item) => {
                const val = item.value === 'on';
                setStrictMcp(val);
                setError(null);
                const n = Number.parseInt(maxTurns.trim(), 10);
                finalize(Number.isFinite(n) && n >= 0 ? n : 30, undefined, val);
              }}
            />
          ) : step === 'permissionMode' ? (
            <Text dimColor>(pending)</Text>
          ) : (
            <Text>{strictMcp ? 'on' : 'off'}</Text>
          )}
        </Box>
      )}

      {isAcp && (
        <Box flexDirection="column">
          <Text>acpMode: </Text>
          {step === 'acpMode' ? (
            <TextInput
              value={acpMode}
              onChange={setAcpMode}
              onSubmit={(val) => {
                const n = Number.parseInt(maxTurns.trim(), 10);
                finalize(Number.isFinite(n) && n >= 0 ? n : 30, undefined, undefined, val);
              }}
              placeholder="optional — e.g. acceptEdits | bypassPermissions"
            />
          ) : steps.indexOf(step) < steps.indexOf('acpMode') ? (
            <Text dimColor>(pending)</Text>
          ) : (
            <Text>{acpMode || '(none)'}</Text>
          )}
          <Box marginTop={1}>
            <Text dimColor>
              Pins the agent to one of its own session modes at start (session/set_mode).
            </Text>
          </Box>
        </Box>
      )}

      {error && (
        <Box marginTop={1}>
          <Text color="red">{error}</Text>
        </Box>
      )}
      <Box marginTop={1}>
        <Text dimColor>(esc to cancel)</Text>
      </Box>
    </Box>
  );
}

type ModelStepState =
  | { mode: 'loading' }
  | { mode: 'select'; ids: string[]; own?: string }
  | { mode: 'manual'; reason: string | null };

function ModelStep({
  provider,
  initialModel,
  onPick,
}: {
  provider: ProviderConfig;
  initialModel?: string;
  onPick: (id: string) => void;
}) {
  const isClaudeCode = provider.type === 'claude-code';
  const isAcp = provider.type === 'acp';
  const [state, setState] = useState<ModelStepState>(
    isClaudeCode ? { mode: 'manual', reason: null } : { mode: 'loading' },
  );
  const [manualValue, setManualValue] = useState(initialModel ?? '');

  useEffect(() => {
    // Claude Code has no list to ask for: straight to manual entry.
    if (isClaudeCode) return;
    let cancelled = false;
    void fetchProviderModels(provider).then((res) => {
      if (cancelled) return;
      if (res.ok && res.ids.length > 0) {
        setState(
          isAcp
            ? { mode: 'select', ids: ['', ...res.ids], own: res.current }
            : { mode: 'select', ids: res.ids.sort() },
        );
      } else if (res.ok) {
        setState({ mode: 'manual', reason: 'provider returned an empty list' });
      } else {
        setState({ mode: 'manual', reason: res.error });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isClaudeCode, isAcp, provider.type, provider.endpoint, provider.apiKey]);

  if (state.mode === 'loading') {
    return <Text dimColor>fetching models from {provider.name}…</Text>;
  }

  if (state.mode === 'manual') {
    return (
      <Box flexDirection="column">
        <TextInput
          value={manualValue}
          onChange={setManualValue}
          onSubmit={() => {
            const v = manualValue.trim();
            // acp: empty leaves the agent its own model.
            if (v || isAcp) onPick(v);
          }}
          placeholder={
            isClaudeCode
              ? 'sonnet | opus | haiku (or full model id)'
              : isAcp
                ? "optional — empty = the agent's own model"
                : 'e.g. gpt-4o-mini'
          }
        />
        {state.reason && (
          <Text dimColor color="yellow">
            {state.reason.slice(0, 200)}
          </Text>
        )}
      </Box>
    );
  }

  const items = [
    ...state.ids.map((id) => ({
      label: id || `the agent's own${state.own ? ` (${state.own})` : ''}`,
      value: `m:${id}`,
    })),
    { label: '✏ enter manually', value: '__manual__' },
  ];
  const initialIndex = initialModel ? Math.max(0, state.ids.indexOf(initialModel)) : 0;

  return (
    <SelectInput
      items={items}
      initialIndex={initialIndex}
      onSelect={(item) => {
        if (item.value === '__manual__') {
          setState({ mode: 'manual', reason: null });
          return;
        }
        onPick(item.value.replace(/^m:/, ''));
      }}
    />
  );
}

function ToolPicker({
  tools,
  allowed,
  confirm,
  onChange,
  onSubmit,
}: {
  tools: Tool[];
  allowed: string[];
  confirm: string[];
  onChange: (allowed: string[], confirm: string[]) => void;
  onSubmit: () => void;
}) {
  const [hl, setHl] = useState(0);

  // Auto-skip when nothing to pick. Intentionally fires only when the list size changes,
  // not on every onSubmit identity change from the parent.
  useEffect(() => {
    if (tools.length === 0) onSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools.length]);

  useInput((input, key) => {
    if (tools.length === 0) return;
    if (key.upArrow) {
      setHl((h) => Math.max(0, h - 1));
    } else if (key.downArrow) {
      setHl((h) => Math.min(tools.length - 1, h + 1));
    } else if (input === ' ') {
      const tool = tools[hl];
      if (!tool) return;
      const cur = getToolState(tool.name, allowed, confirm);
      const next = applyToolState(tool.name, cycleToolState(cur), allowed, confirm);
      onChange(next.allowed, next.confirm);
    } else if (key.return) {
      onSubmit();
    }
  });

  if (tools.length === 0) {
    return <Text dimColor> (no tools registered, skipping)</Text>;
  }

  return (
    <Box flexDirection="column">
      {tools.map((t, i) => {
        const state = getToolState(t.name, allowed, confirm);
        const cursor = i === hl ? '›' : ' ';
        const checkbox = state === 'inactive' ? '[ ]' : state === 'active' ? '[x]' : '[!]';
        const checkboxColor = state === 'confirm' ? 'yellow' : undefined;
        const dangerSuffix = t.dangerous ? ' (dangerous)' : '';
        const desc = t.description.length > 60 ? `${t.description.slice(0, 57)}…` : t.description;
        return (
          <Text key={t.name}>
            {`  ${cursor} `}
            <Text color={checkboxColor}>{checkbox}</Text> <Text bold={i === hl}>{t.name}</Text>
            <Text dimColor>{`${dangerSuffix} — ${desc}`}</Text>
          </Text>
        );
      })}
      <Text dimColor> (↑/↓ navigate · space cycles inactive → active → confirm · enter)</Text>
    </Box>
  );
}

function PluginPicker({
  plugins,
  value,
  onChange,
  onSubmit,
}: {
  plugins: PluginRecord[];
  value: string[];
  onChange: (v: string[]) => void;
  onSubmit: () => void;
}) {
  const [hl, setHl] = useState(0);

  // Auto-skip when nothing to pick — but keep the user in the step long
  // enough to read the hint, by surfacing a Continue line they can press
  // enter on. (Skipping silently would advance instantly when no plugins
  // are configured, hiding the fact that the field exists.)
  useInput((_input, key) => {
    if (plugins.length === 0) {
      if (key.return) onSubmit();
      return;
    }
    if (key.upArrow) {
      setHl((h) => Math.max(0, h - 1));
    } else if (key.downArrow) {
      setHl((h) => Math.min(plugins.length - 1, h + 1));
    } else if (_input === ' ') {
      const p = plugins[hl];
      if (!p) return;
      const set = new Set(value);
      if (set.has(p.name)) set.delete(p.name);
      else set.add(p.name);
      onChange([...set]);
    } else if (key.return) {
      onSubmit();
    }
  });

  if (plugins.length === 0) {
    return (
      <Box flexDirection="column">
        <Text dimColor> (no discovered plugins — add a source from the Plugins menu)</Text>
        <Text dimColor> (enter to continue)</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      {plugins.map((p, i) => {
        const checked = value.includes(p.name);
        const cursor = i === hl ? '›' : ' ';
        const checkbox = checked ? '[x]' : '[ ]';
        const desc = p.description
          ? p.description.length > 60
            ? `${p.description.slice(0, 57)}…`
            : p.description
          : '';
        return (
          <Text key={p.id}>
            {`  ${cursor} ${checkbox} `}
            <Text bold={i === hl}>{p.name}</Text>
            <Text dimColor>{` [${p.manifestKind}]${desc ? ` — ${desc}` : ''}`}</Text>
          </Text>
        );
      })}
      <Text dimColor> (↑/↓ navigate · space toggle · enter confirm)</Text>
    </Box>
  );
}

function McpPicker({
  servers,
  value,
  onChange,
  onSubmit,
}: {
  servers: McpServerConfig[];
  value: string[];
  onChange: (v: string[]) => void;
  onSubmit: () => void;
}) {
  const [hl, setHl] = useState(0);

  useInput((_input, key) => {
    if (servers.length === 0) {
      if (key.return) onSubmit();
      return;
    }
    if (key.upArrow) {
      setHl((h) => Math.max(0, h - 1));
    } else if (key.downArrow) {
      setHl((h) => Math.min(servers.length - 1, h + 1));
    } else if (_input === ' ') {
      const s = servers[hl];
      if (!s) return;
      const set = new Set(value);
      if (set.has(s.id)) set.delete(s.id);
      else set.add(s.id);
      onChange([...set]);
    } else if (key.return) {
      onSubmit();
    }
  });

  if (servers.length === 0) {
    return (
      <Box flexDirection="column">
        <Text dimColor> (no MCP servers configured — add one from the MCP Servers menu)</Text>
        <Text dimColor> (enter to continue)</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      {servers.map((s, i) => {
        const checked = value.includes(s.id);
        const cursor = i === hl ? '›' : ' ';
        const checkbox = checked ? '[x]' : '[ ]';
        const tail = `${s.transport} · ${s.enabled ? 'enabled' : 'disabled'}`;
        return (
          <Text key={s.id}>
            {`  ${cursor} ${checkbox} `}
            <Text bold>{s.name}</Text>
            <Text dimColor>{`  (${tail})`}</Text>
          </Text>
        );
      })}
      <Text dimColor> (↑/↓ navigate · space toggle · enter confirm)</Text>
    </Box>
  );
}

function formatRelative(d: Date): string {
  const diff = Date.now() - d.getTime();
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return d.toISOString().slice(0, 10);
}
