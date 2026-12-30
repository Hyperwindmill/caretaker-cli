// What the supervisor's settings have in common: who can judge, and the
// difference between "not chosen" and "the agent's own model".

import type { AgentConfig, ProviderConfig, SupervisorConfig } from 'caretaker-types';

/** The agents that can judge: those whose model caretaker calls itself. */
export function judges(agents: AgentConfig[], providers: ProviderConfig[]): AgentConfig[] {
  return agents.filter((a) => {
    const provider = providers.find((p) => p.name === a.provider);
    return provider && provider.type !== 'claude-code' && provider.type !== 'acp';
  });
}

export function supervisorConfig(form: { enabled: boolean; agentId: string; rules: string }): SupervisorConfig | undefined {
  const rules = form.rules.trim();
  const out: SupervisorConfig = {
    ...(form.enabled ? { enabled: true } : {}),
    ...(form.agentId ? { agentId: form.agentId } : {}),
    ...(rules ? { rules } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The agent form's two selects. `general` = no choice of its own. */
export type OwnChoice = { enabled: 'general' | 'on' | 'off'; judge: 'general' | 'same' | `agent:${string}` };

export const ownChoice = (s: AgentConfig['supervisor']): OwnChoice => ({
  enabled: s?.enabled === undefined ? 'general' : s.enabled ? 'on' : 'off',
  judge: s?.agentId === undefined ? 'general' : s.agentId === '' ? 'same' : `agent:${s.agentId}`,
});

export function fromOwnChoice({ enabled, judge }: OwnChoice): { supervisor?: AgentConfig['supervisor'] } {
  const supervisor = {
    ...(enabled === 'general' ? {} : { enabled: enabled === 'on' }),
    ...(judge === 'general' ? {} : { agentId: judge === 'same' ? '' : judge.slice('agent:'.length) }),
  };
  return Object.keys(supervisor).length > 0 ? { supervisor } : {};
}
