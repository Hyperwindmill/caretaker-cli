// `caretaker acp --setup` opens the GUI with `?setup`: only the settings, and a
// bar that says what an editor still needs from caretaker (SetupBanner.tsx).

export type SetupStep = { step: 'provider' } | { step: 'agent' } | { step: 'ready'; agent: string };

/** Same rule as `firstUsableAgent` in cli/acp/setup.ts. */
export function setupStep(
  providers: { name: string }[],
  agents: { name: string; provider: string }[],
): SetupStep {
  if (providers.length === 0) return { step: 'provider' };
  const usable = agents.find((a) => providers.some((p) => p.name === a.provider));
  return usable ? { step: 'ready', agent: usable.name } : { step: 'agent' };
}

export const isSetupPage = (search: string): boolean => new URLSearchParams(search).has('setup');
