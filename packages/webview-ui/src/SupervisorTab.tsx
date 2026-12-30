import { useEffect, useRef, useState } from 'react';
import type { AgentConfig, CaretakerConfig } from 'caretaker-types';
import { useTranslation } from 'react-i18next';
import { judges, supervisorConfig } from './supervisor_utils.js';

export interface SupervisorTabProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  onSave: (config: CaretakerConfig) => void;
}

/** The general settings of the supervisor; an agent can have its own (AgentsTab). */
export function SupervisorTab({ config, agents, onSave }: SupervisorTabProps) {
  const { t } = useTranslation();
  const current = config.supervisor;
  const [enabled, setEnabled] = useState(current?.enabled ?? false);
  const [tasks, setTasks] = useState(current?.tasks ?? false);
  const [services, setServices] = useState(current?.services ?? false);
  const [agentId, setAgentId] = useState(current?.agentId ?? '');
  const [rules, setRules] = useState(current?.rules ?? '');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const submitted = useRef<CaretakerConfig['supervisor']>(undefined);

  useEffect(() => {
    if (saveState === 'saving' && JSON.stringify(config.supervisor) === JSON.stringify(submitted.current)) setSaveState('saved');
  }, [config, saveState]);
  useEffect(() => {
    if (saveState !== 'saved') return;
    const timer = setTimeout(() => setSaveState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [saveState]);

  const candidates = judges(agents, config.providers);

  const save = () => {
    const { supervisor: _previous, ...rest } = config;
    submitted.current = supervisorConfig({ enabled, tasks, services, agentId, rules });
    setSaveState('saving');
    onSave(submitted.current ? { ...rest, supervisor: submitted.current } : rest);
  };

  return (
    <div className="glass-form">
      <h4>{t('supervisor.title')}</h4>
      <div className="glass-form__body">
        <p className="supervisor-intro">{t('supervisor.intro')}</p>
        <p className="supervisor-intro">{t('supervisor.warning')}</p>
        <div className="form-group form-group--checkbox">
          <label htmlFor="supervisor-enabled">
            <input id="supervisor-enabled" type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            {t('supervisor.enable')}
          </label>
          <small>{t('supervisor.enableHint')}</small>
        </div>
        <div className="form-group form-group--checkbox">
          <label htmlFor="supervisor-tasks">
            <input id="supervisor-tasks" type="checkbox" checked={tasks} onChange={(e) => setTasks(e.target.checked)} />
            {t('supervisor.enableTasks')}
          </label>
          <small>{t('supervisor.enableTasksHint')}</small>
        </div>
        <div className="form-group form-group--checkbox">
          <label htmlFor="supervisor-services">
            <input id="supervisor-services" type="checkbox" checked={services} onChange={(e) => setServices(e.target.checked)} />
            {t('supervisor.enableServices')}
          </label>
          <small>{t('supervisor.enableServicesHint')}</small>
        </div>
        <div className="form-group">
          <label htmlFor="supervisor-agent">{t('supervisor.who')}</label>
          <select id="supervisor-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">{t('supervisor.sameModel')}</option>
            {candidates.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.model}
              </option>
            ))}
            {agentId && !candidates.some((a) => a.id === agentId) && <option value={agentId}>{agentId}</option>}
          </select>
          <small>{t('supervisor.whoHint')}</small>
          {agentId && !candidates.some((a) => a.id === agentId) && (
            <small className="form-error">{t('settings.agentGone')}</small>
          )}
        </div>
        <div className="form-group">
          <label htmlFor="supervisor-rules">{t('supervisor.rules')}</label>
          <textarea
            id="supervisor-rules"
            rows={5}
            placeholder={t('supervisor.rulesPlaceholder')}
            value={rules}
            onChange={(e) => setRules(e.target.value)}
          />
          <small>{t('supervisor.rulesHint')}</small>
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn--primary" onClick={save}>
          {t('common.save')}
        </button>
        <span role="status" aria-live="polite" className="form-save-state">
          {saveState === 'saving' ? t('common.saving') : saveState === 'saved' ? t('common.saved') : ''}
        </span>
      </div>
    </div>
  );
}
