// What the supervisor's settings have in common: who can judge, and the
// difference between "not chosen" and "the agent's own model".

import type { AgentConfig, ProviderConfig, SupervisorConfig } from 'caretaker-types';

/** The agents that can judge: all but those on the deprecated `claude -p`. */
export function judges(agents: AgentConfig[], providers: ProviderConfig[]): AgentConfig[] {
  return agents.filter((a) => {
    const provider = providers.find((p) => p.name === a.provider);
    return provider && provider.type !== 'claude-code';
  });
}

export function supervisorConfig(form: { enabled: boolean; tasks: boolean; services: boolean; agentId: string; rules: string }): SupervisorConfig | undefined {
  const rules = form.rules.trim();
  const out: SupervisorConfig = {
    ...(form.enabled ? { enabled: true } : {}),
    ...(form.tasks ? { tasks: true } : {}),
    ...(form.services ? { services: true } : {}),
    ...(form.agentId ? { agentId: form.agentId } : {}),
    ...(rules ? { rules } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The agent form's selects. `general` = no choice of its own. */
type OnOff = 'general' | 'on' | 'off';
export type OwnChoice = { enabled: OnOff; tasks: OnOff; services: OnOff; judge: 'general' | 'same' | `agent:${string}` };

const onOff = (v: boolean | undefined): OnOff => (v === undefined ? 'general' : v ? 'on' : 'off');

export const ownChoice = (s: AgentConfig['supervisor']): OwnChoice => ({
  enabled: onOff(s?.enabled),
  tasks: onOff(s?.tasks),
  services: onOff(s?.services),
  judge: s?.agentId === undefined ? 'general' : s.agentId === '' ? 'same' : `agent:${s.agentId}`,
});

export function fromOwnChoice({ enabled, tasks, services, judge }: OwnChoice): { supervisor?: AgentConfig['supervisor'] } {
  const supervisor = {
    ...(enabled === 'general' ? {} : { enabled: enabled === 'on' }),
    ...(tasks === 'general' ? {} : { tasks: tasks === 'on' }),
    ...(services === 'general' ? {} : { services: services === 'on' }),
    ...(judge === 'general' ? {} : { agentId: judge === 'same' ? '' : judge.slice('agent:'.length) }),
  };
  return Object.keys(supervisor).length > 0 ? { supervisor } : {};
}
