// Agent tool picker for native agents: builtin tools plus every enabled MCP
// server, one Off / Allow / Ask control per entry, in a grid that wraps into
// as many columns as the width allows. Server tool lists are remote, so a
// server group fetches its list the first time it is expanded. State and
// save rules live in tool_policy.ts.

import { useEffect, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon } from './icons.js';
import {
  bulkSet,
  extraBuiltinKeys,
  serverPrefix,
  setMode,
  type Mode,
  type PolicyState,
} from './tool_policy.js';
import { useTranslation } from 'react-i18next';

export interface ServerToolsState {
  tools?: { name: string; description?: string }[];
  error?: string;
  loading?: boolean;
}

interface Props {
  builtinTools: string[];
  /** Enabled MCP servers, in display order. */
  servers: { id: string; name: string }[];
  state: PolicyState;
  /** Receives an updater, so quick successive clicks never read a stale state. */
  onChange: (update: (prev: PolicyState) => PolicyState) => void;
  serverTools: Record<string, ServerToolsState>;
  /** Asks the host for a server's tool list (called once per server). */
  onFetchServerTools: (serverId: string) => void;
}

interface Cell {
  key: string;
  label: string;
  title: string;
  disabled: boolean;
  accent?: boolean;
}

const MODES: Mode[] = ['off', 'allow', 'ask'];

export function ModeControl({ value, disabled, label, onSet }: {
  value: Mode;
  disabled: boolean;
  label: string;
  onSet: (m: Mode) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="tri-seg" role="group" aria-label={label}>
      {MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          disabled={disabled}
          aria-pressed={value === mode}
          className={`tri-seg__btn${value === mode ? ` tri-seg__btn--${mode}` : ''}`}
          onClick={() => onSet(mode)}
        >
          {t(`tools.mode.${mode}`)}
        </button>
      ))}
    </div>
  );
}

export function ToolPolicyPicker({
  builtinTools,
  servers,
  state,
  onChange,
  serverTools,
  onFetchServerTools,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  // Servers the agent already uses start open; the rest stay collapsed (nothing fetched).
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(servers.filter((s) => Object.keys(state).some((k) => k.startsWith(serverPrefix(s.id)))).map((s) => s.id)),
  );

  useEffect(() => {
    for (const id of expanded) if (!serverTools[id]) onFetchServerTools(id);
  }, [expanded, serverTools, onFetchServerTools]);

  const q = query.trim().toLowerCase();
  const matches = (label: string) => !q || label.toLowerCase().includes(q);
  const modeOf = (key: string): Mode => state[key] ?? 'off';

  // Individual picks under a builtin namespace (e.g. only mcp__email__email_read)
  // keep their own cells, fixed at open so switching one off does not make it vanish.
  const [extraKeys] = useState(() => extraBuiltinKeys(state, builtinTools));
  const builtinCells: Cell[] = [...builtinTools, ...extraKeys]
    .filter(matches)
    .map((tool) => {
      const ns = builtinTools.find((w) => w.endsWith('__*') && tool !== w && tool.startsWith(w.slice(0, -1)));
      return { key: tool, label: tool, title: tool, disabled: ns !== undefined && modeOf(ns) !== 'off' };
    });

  const serverGroups = servers.map((s) => {
        const prefix = serverPrefix(s.id);
        const wildcard = `${prefix}*`;
        const all = modeOf(wildcard) !== 'off';
        const fetched = serverTools[s.id]?.tools ?? [];
        const described = new Map(fetched.map((tool) => [prefix + tool.name, tool.description ?? '']));
        // Entries already configured render even when the list failed to load,
        // so they can still be switched off.
        for (const k of Object.keys(state)) {
          if (k.startsWith(prefix) && k !== wildcard && !described.has(k)) described.set(k, '');
        }
        const tools: Cell[] = [...described.entries()]
          .map(([key, description]) => {
            const label = key.slice(prefix.length);
            return { key, label, title: description ? `${key}\n\n${description}` : key, disabled: all };
          })
          .filter((c) => matches(c.label));
        const allCell: Cell | null = q
          ? null
          : { key: wildcard, label: t('tools.all'), title: `${wildcard}\n\n${t('tools.allHint')}`, disabled: false, accent: true };
        const onCount = Object.entries(state).filter(([k, m]) => k.startsWith(prefix) && m !== 'off').length;
        return { server: s, cells: allCell ? [allCell, ...tools] : tools, onCount, open: expanded.has(s.id) };
      });

  const visibleKeys = [
    ...builtinCells,
    ...serverGroups.filter((g) => g.open).flatMap((g) => g.cells),
  ]
    .filter((c) => !c.disabled)
    .map((c) => c.key);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderCell = (c: Cell) => {
    const mode = modeOf(c.key);
    return (
      <div
        key={c.key}
        className={`tool-cell${mode !== 'off' ? ' tool-cell--on' : ''}${c.disabled ? ' tool-cell--disabled' : ''}${c.accent ? ' tool-cell--all' : ''}`}
      >
        <span className="tool-cell__name" title={c.title}>{c.label}</span>
        <ModeControl
          value={mode}
          disabled={c.disabled}
          label={c.label}
          onSet={(m) => onChange((prev) => setMode(prev, c.key, m))}
        />
      </div>
    );
  };

  return (
    <div className="tool-policy">
      <div className="tool-policy__bar">
        <input
          type="text"
          className="tool-policy__filter"
          placeholder={t('tools.filter')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="tool-policy__bulk-label">{t('tools.setVisible')}</span>
        {MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            className="btn btn--secondary tool-policy__bulk"
            disabled={visibleKeys.length === 0}
            onClick={() => onChange((prev) => bulkSet(prev, visibleKeys, mode))}
          >
            {t(`tools.mode.${mode}`)}
          </button>
        ))}
      </div>

      {builtinCells.length > 0 && (
        <>
          <div className="tool-policy__group">{t('tools.builtin')}</div>
          <div className="tool-policy__grid">{builtinCells.map(renderCell)}</div>
        </>
      )}

      {serverGroups.map(({ server, cells, onCount, open }) => {
        if (q && cells.length === 0 && !server.name.toLowerCase().includes(q)) return null;
        const st = serverTools[server.id];
        return (
          <div key={server.id}>
            <button
              type="button"
              className="tool-policy__group tool-policy__group--server"
              aria-expanded={open}
              onClick={() => toggle(server.id)}
            >
              {open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
              <span>MCP · {server.name}</span>
              {onCount > 0 && <span className="tool-policy__count">{t('tools.onCount', { count: onCount })}</span>}
            </button>
            {open && (
              <>
                {st?.loading && <div className="tool-policy__note">{t('tools.loading')}</div>}
                {st?.error && <div className="tool-policy__note tool-policy__note--error">{t('tools.listFailed', { error: st.error })}</div>}
                <div className="tool-policy__grid">{cells.map(renderCell)}</div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
