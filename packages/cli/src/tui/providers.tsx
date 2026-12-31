import { useEffect, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import SelectInput from 'ink-select-input';
import TextInput from 'ink-text-input';
import { loadAgents, loadConfig, saveConfig } from '../store/json.js';
import { fetchAcpRegistry } from '../acp/index.js';
import type { AcpAgentPreset, ProviderConfig } from '../types.js';

type Mode = 'list' | 'detail' | 'create' | 'edit' | 'delete';

export default function Providers({ onBack }: { onBack: () => void }) {
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<Mode>('list');
  const [selected, setSelected] = useState<ProviderConfig | null>(null);
  const [agentDeps, setAgentDeps] = useState<number>(0);

  useEffect(() => {
    void loadConfig().then((c) => {
      setProviders(c.providers);
      setLoaded(true);
    });
  }, []);

  useInput((_input, key) => {
    if (!key.escape) return;
    if (mode === 'list') onBack();
    else if (mode === 'detail') setMode('list');
    else if (mode === 'delete') setMode('detail');
    // create/edit: handled by ProviderForm
  });

  if (!loaded) return <Text dimColor>loading…</Text>;

  if (mode === 'create') {
    return (
      <ProviderForm
        existingNames={providers.map((p) => p.name)}
        onCancel={() => setMode('list')}
        onSave={async (p) => {
          const c = await loadConfig();
          c.providers = [...c.providers, p];
          await saveConfig(c);
          setProviders(c.providers);
          setMode('list');
        }}
      />
    );
  }

  if (mode === 'edit' && selected) {
    return (
      <ProviderForm
        existingNames={providers.map((p) => p.name)}
        initial={selected}
        onCancel={() => setMode('detail')}
        onSave={async (p) => {
          const c = await loadConfig();
          c.providers = c.providers.map((x) => (x.name === p.name ? p : x));
          await saveConfig(c);
          setProviders(c.providers);
          setSelected(p);
          setMode('detail');
        }}
      />
    );
  }

  if (mode === 'delete' && selected) {
    if (agentDeps > 0) {
      return (
        <Box flexDirection="column">
          <Text bold>Cannot delete "{selected.name}"</Text>
          <Text color="red">
            {agentDeps} agent{agentDeps === 1 ? '' : 's'} reference this provider.
          </Text>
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
        <Text>Delete provider "{selected.name}"?</Text>
        <Box marginTop={1}>
          <SelectInput
            items={[
              { label: 'No, cancel', value: 'no' },
              { label: 'Yes, delete', value: 'yes' },
            ]}
            onSelect={async (item) => {
              if (item.value === 'no') return setMode('detail');
              const c = await loadConfig();
              c.providers = c.providers.filter((x) => x.name !== selected.name);
              await saveConfig(c);
              setProviders(c.providers);
              setSelected(null);
              setMode('list');
            }}
          />
        </Box>
      </Box>
    );
  }

  if (mode === 'detail' && selected) {
    return (
      <Box flexDirection="column">
        <Text bold>{selected.name}</Text>
        {selected.type === 'acp' ? (
          <>
            <Text>type: External agent (ACP)</Text>
            {selected.acpAgentId && <Text>agent: {selected.acpAgentId}</Text>}
            <Text>command: {selected.command || '(none)'}</Text>
            <Text>args: {(selected.args ?? []).join(' ') || '(none)'}</Text>
          </>
        ) : selected.type === 'claude-code' ? (
          <>
            <Text>type: claude-code</Text>
            <Text>command: {selected.command || '(default: claude on PATH)'}</Text>
          </>
        ) : (
          <>
            {selected.type === 'anthropic' && <Text>type: Anthropic API</Text>}
            {selected.type === 'openai-responses' && <Text>type: Responses API</Text>}
            <Text>endpoint: {selected.endpoint}</Text>
            <Text>apiKey: {selected.apiKey ? '(set)' : '(none)'}</Text>
          </>
        )}
        <Box marginTop={1}>
          <SelectInput
            items={[
              { label: 'Edit', value: 'edit' },
              { label: 'Delete', value: 'delete' },
              { label: '← Back', value: 'back' },
            ]}
            onSelect={async (item) => {
              if (item.value === 'edit') return setMode('edit');
              if (item.value === 'delete') {
                const agents = await loadAgents();
                setAgentDeps(agents.filter((a) => a.provider === selected.name).length);
                return setMode('delete');
              }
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
    ...providers.map((p) => ({
      label:
        p.type === 'acp'
          ? `${p.name}  —  External agent (ACP) — ${p.command ?? ''} ${(p.args ?? []).join(' ')}`.trim()
          : p.type === 'claude-code'
            ? `${p.name}  —  Claude Code (local CLI)${p.command ? `  —  ${p.command}` : ''}`
            : `${p.name}  —  ${p.endpoint}`,
      value: `p:${p.name}`,
    })),
    { label: '+ Create new', value: '__new__' },
    { label: '← Back', value: '__back__' },
  ];

  return (
    <Box flexDirection="column">
      <Text bold>Providers</Text>
      <Box marginTop={1}>
        <SelectInput
          items={items}
          onSelect={(item) => {
            if (item.value === '__back__') return onBack();
            if (item.value === '__new__') return setMode('create');
            const name = item.value.slice(2);
            setSelected(providers.find((p) => p.name === name) ?? null);
            setMode('detail');
          }}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>(esc to go back)</Text>
      </Box>
    </Box>
  );
}

type FormStep = 'type' | 'name' | 'preset' | 'endpoint' | 'apiKey' | 'command' | 'args';
type ProviderType = NonNullable<ProviderConfig['type']>;
/** Grok, Gemini and OpenRouter speak OpenAI's APIs and are saved with its types. */
type ProviderKind = ProviderType | 'grok' | 'gemini' | 'openrouter';

const DEFAULT_URLS: Partial<Record<ProviderKind, string>> = {
  'openai-responses': 'https://api.openai.com',
  grok: 'https://api.grok.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  anthropic: 'https://api.anthropic.com',
};

const TYPE_ITEMS: Array<{ label: string; value: ProviderKind }> = [
  { label: 'OpenAI-compatible endpoint', value: 'openai' },
  { label: 'OpenAI', value: 'openai-responses' },
  { label: 'Grok (xAI), not yet tried with a real key', value: 'grok' },
  { label: 'Gemini (Google), not yet tried with a real key', value: 'gemini' },
  { label: 'OpenRouter, not yet tried with a real key', value: 'openrouter' },
  { label: 'Anthropic API (Claude)', value: 'anthropic' },
  { label: 'Claude Code (local CLI)', value: 'claude-code' },
  { label: 'External agent (ACP)', value: 'acp' },
];

function ProviderForm({
  existingNames,
  initial,
  onSave,
  onCancel,
}: {
  existingNames: string[];
  initial?: ProviderConfig;
  onSave: (p: ProviderConfig) => void | Promise<void>;
  onCancel: () => void;
}) {
  const isEdit = !!initial;
  // Editing an existing provider keeps its type fixed — agents reference
  // providers by name, so switching type out from under them is a footgun
  // (same rationale as the webview form).
  const [kind, setKind] = useState<ProviderKind>(initial?.type ?? 'openai');
  const type: ProviderType = kind === 'grok' ? 'openai-responses' : kind === 'gemini' || kind === 'openrouter' ? 'openai' : kind;
  const [step, setStep] = useState<FormStep>(
    isEdit ? (type === 'acp' || type === 'claude-code' ? 'command' : 'endpoint') : 'type',
  );
  const [name, setName] = useState(initial?.name ?? '');
  const [endpoint, setEndpoint] = useState(initial?.endpoint ?? '');
  const [apiKey, setApiKey] = useState(initial?.apiKey ?? '');
  const [command, setCommand] = useState(initial?.command ?? '');
  const [args, setArgs] = useState((initial?.args ?? []).join(' '));
  const [presets, setPresets] = useState<AcpAgentPreset[]>([]);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [presetLabel, setPresetLabel] = useState<string>('Custom (manual command)');
  const [selfLoaded, setSelfLoaded] = useState<string[]>(initial?.selfLoadedContextFiles ?? []);
  const [env, setEnv] = useState<Record<string, string> | undefined>(initial?.env);
  const [acpAgentId, setAcpAgentId] = useState(initial?.acpAgentId);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (step === 'preset') {
      void fetchAcpRegistry()
        .then(setPresets)
        .catch((e) => {
          setPresetError(String(e));
          setStep('command');
        });
    }
  }, [step]);

  useInput((_input, key) => {
    if (key.escape) onCancel();
  });

  const presetItems = [
    { label: 'Custom (manual command)', value: 'custom' },
    ...presets.map((p) => ({
      label: p.dist
        ? p.dist.kind === 'binary'
          ? `${p.name} (binary — install from the web GUI, or enter the path manually)`
          : p.name
        : `${p.name} (not available on this platform)`,
      value: p.id,
    })),
  ];

  const handleSelectPreset = (item: { value: string }) => {
    if (item.value === 'custom') {
      setPresetLabel('Custom (manual command)');
      setSelfLoaded([]);
      setEnv(undefined);
      setStep('command');
      return;
    }
    const chosen = presets.find((p) => p.id === item.value);
    if (!chosen) {
      setStep('command');
      return;
    }
    setPresetLabel(chosen.name);
    setAcpAgentId(chosen.id);
    setSelfLoaded(chosen.selfLoadedContextFiles);
    if (chosen.dist?.env) setEnv(chosen.dist.env);
    // Prefill only — the user reviews command/args before saving. A binary
    // preset has no command yet (install from the web GUI or type the path) but
    // its registry args still apply (Antigravity on Linux needs `--uid=`).
    setCommand(chosen.dist && chosen.dist.kind !== 'binary' ? chosen.dist.command : '');
    setArgs((chosen.dist?.args ?? []).join(' '));
    setStep('command');
  };

  const finalize = () => {
    if (type === 'acp') {
      const p: ProviderConfig = {
        name: name.trim(),
        type: 'acp',
        endpoint: '',
        command: command.trim(),
      };
      const argList = args.trim() ? args.trim().split(/\s+/) : [];
      if (argList.length) p.args = argList;
      if (acpAgentId) p.acpAgentId = acpAgentId;
      const envToSave = env ?? initial?.env;
      if (envToSave) p.env = envToSave;
      const selfLoadedToSave = selfLoaded.length ? selfLoaded : initial?.selfLoadedContextFiles;
      if (selfLoadedToSave?.length) p.selfLoadedContextFiles = selfLoadedToSave;
      void onSave(p);
      return;
    }
    if (type === 'claude-code') {
      const p: ProviderConfig = { name: name.trim(), type: 'claude-code', endpoint: '' };
      if (command.trim()) p.command = command.trim();
      void onSave(p);
      return;
    }
    const p: ProviderConfig = {
      name: name.trim(),
      ...(type === 'anthropic' || type === 'openai-responses' ? { type } : {}),
      endpoint: endpoint.trim(),
    };
    if (apiKey.trim()) p.apiKey = apiKey.trim();
    void onSave(p);
  };

  const submit = () => {
    if (step === 'type') {
      setError(null);
      setStep('name');
    } else if (step === 'name') {
      const v = name.trim();
      if (!v) return setError('name is required');
      if (existingNames.includes(v)) return setError('name already exists');
      setError(null);
      if (type === 'acp') {
        setStep('preset');
      } else if (type === 'claude-code') {
        setStep('command');
      } else {
        setStep('endpoint');
      }
    } else if (step === 'endpoint') {
      const v = endpoint.trim();
      if (!v) return setError('endpoint is required');
      setError(null);
      setStep('apiKey');
    } else if (step === 'command') {
      if (type === 'acp') {
        const v = command.trim();
        if (!v) return setError('command is required (e.g. npx or binary path)');
        setError(null);
        setStep('args');
      } else {
        setError(null);
        finalize();
      }
    } else if (step === 'args') {
      setError(null);
      finalize();
    } else {
      finalize();
    }
  };

  const stepOrder: FormStep[] =
    type === 'acp'
      ? ['type', 'name', 'preset', 'command', 'args']
      : type === 'claude-code'
        ? ['type', 'name', 'command']
        : ['type', 'name', 'endpoint', 'apiKey'];
  const currentIdx = stepOrder.indexOf(step);
  const isPending = (s: FormStep) => stepOrder.indexOf(s) > currentIdx;

  return (
    <Box flexDirection="column">
      <Text bold>{isEdit ? `Edit provider "${initial!.name}"` : 'New provider'}</Text>
      <Box marginTop={1}>
        <Text>type: </Text>
        {!isEdit && step === 'type' ? (
          <SelectInput
            items={TYPE_ITEMS}
            initialIndex={TYPE_ITEMS.findIndex((i) => i.value === kind)}
            onSelect={(item) => {
              setKind(item.value);
              setEndpoint(DEFAULT_URLS[item.value] ?? '');
              setError(null);
              setStep('name');
            }}
          />
        ) : (
          <Text>
            {isEdit && type === 'openai-responses'
              ? 'Responses API'
              : TYPE_ITEMS.find((i) => i.value === kind)?.label}
          </Text>
        )}
      </Box>
      <Box>
        <Text>name: </Text>
        {!isEdit && step === 'name' ? (
          <TextInput value={name} onChange={setName} onSubmit={submit} />
        ) : isPending('name') ? (
          <Text dimColor>(pending)</Text>
        ) : (
          <Text>{name}</Text>
        )}
      </Box>
      {type === 'acp' ? (
        <>
          {!isEdit && (
            <Box flexDirection="column">
              <Box>
                <Text>preset: </Text>
                {step === 'preset' ? (
                  presets.length === 0 && !presetError ? (
                    <Text dimColor>loading presets…</Text>
                  ) : (
                    <SelectInput items={presetItems} onSelect={handleSelectPreset} />
                  )
                ) : isPending('preset') ? (
                  <Text dimColor>(pending)</Text>
                ) : (
                  <Text>{presetLabel}</Text>
                )}
              </Box>
              {presetError && (
                <Box>
                  <Text dimColor>Registry unavailable ({presetError}) — enter command manually</Text>
                </Box>
              )}
            </Box>
          )}
          <Box>
            <Text>command: </Text>
            {step === 'command' ? (
              <TextInput
                value={command}
                onChange={setCommand}
                onSubmit={submit}
                placeholder="npx or /path/to/binary"
              />
            ) : isPending('command') ? (
              <Text dimColor>(pending)</Text>
            ) : (
              <Text>{command}</Text>
            )}
          </Box>
          <Box>
            <Text>arguments: </Text>
            {step === 'args' ? (
              <TextInput
                value={args}
                onChange={setArgs}
                onSubmit={submit}
                placeholder="@agentclientprotocol/claude-agent-acp"
              />
            ) : isPending('args') ? (
              <Text dimColor>(pending)</Text>
            ) : (
              <Text>{args || '(none)'}</Text>
            )}
          </Box>
          <Box marginTop={1}>
            <Text dimColor>
              Space-separated arguments for the agent server. Edit caretaker.json for env vars.
            </Text>
          </Box>
        </>
      ) : type === 'claude-code' ? (
        <>
          <Box>
            <Text>command: </Text>
            {step === 'command' ? (
              <TextInput
                value={command}
                onChange={setCommand}
                onSubmit={submit}
                placeholder="claude (default: resolved from PATH)"
              />
            ) : isPending('command') ? (
              <Text dimColor>(pending)</Text>
            ) : (
              <Text>{command || '(default: claude on PATH)'}</Text>
            )}
          </Box>
          <Box marginTop={1}>
            <Text dimColor>
              Uses your local Claude Code session; Anthropic may bill programmatic use as extra
              usage.
            </Text>
          </Box>
        </>
      ) : (
        <>
          <Box>
            <Text>endpoint: </Text>
            {step === 'endpoint' ? (
              <TextInput
                value={endpoint}
                onChange={setEndpoint}
                onSubmit={submit}
                placeholder="https://api.openai.com"
              />
            ) : isPending('endpoint') ? (
              <Text dimColor>(pending)</Text>
            ) : (
              <Text>{endpoint}</Text>
            )}
          </Box>
          <Box>
            <Text>apiKey: </Text>
            {step === 'apiKey' ? (
              <TextInput
                value={apiKey}
                onChange={setApiKey}
                onSubmit={submit}
                placeholder={isEdit ? '(enter to keep current)' : '(optional, enter to skip)'}
                mask="*"
              />
            ) : isPending('apiKey') ? (
              <Text dimColor>(pending)</Text>
            ) : (
              <Text>{apiKey ? '(set)' : '(none)'}</Text>
            )}
          </Box>
        </>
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
