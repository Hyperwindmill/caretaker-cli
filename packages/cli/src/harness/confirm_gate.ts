// Shared confirm-gate state for interactive chat surfaces (web, VSCode, TUI).
//
// Native and claude-code agents gate by the user's [!] picker selection
// (agent.confirmTools): only listed names prompt, and "always" un-lists the
// name for the rest of the controller's lifetime. An entry ending in `*`
// (`mcp__task__*`, `mcp__<serverId>__*`) covers every tool with that prefix;
// "always" on one of them stops asking for that tool only.
//
// ACP agents invert the rule: agent.confirmTools is always empty (the picker
// does not apply to external runners), and a session/request_permission means
// the agent's OWN permission model already decided this call was worth asking
// about — so every request surfaces a card, and "always" is remembered
// per tool name in-memory.
//
// A sub-agent's call reaches the gate of the chat's agent with the sub-agent's
// own rules: it asks when either says so, and one "always" covers both.

import type { ConfirmDecision, ConfirmRules } from './tools/index.js';

export class ConfirmGateState {
  private readonly isAcp: boolean;
  /** Native mode: names that still prompt ("always" removes). */
  private readonly confirmSet: Set<string>;
  /** Native mode: prefixes of the `*` entries in confirmTools. */
  private readonly confirmPrefixes: string[];
  /** Native mode: names granted "always" (beats a covering wildcard). */
  private readonly granted = new Set<string>();
  /** ACP mode: names the user already granted "always" (adds). */
  private readonly acpAllowed = new Set<string>();

  constructor(providerType: string | undefined, confirmTools: string[] | undefined) {
    this.isAcp = providerType === 'acp';
    this.confirmSet = new Set(confirmTools ?? []);
    this.confirmPrefixes = [...this.confirmSet]
      .filter((n) => n.endsWith('*'))
      .map((n) => n.slice(0, -1));
  }

  needsAsk(name: string, subAgents: ConfirmRules[] = []): boolean {
    if (this.granted.has(name) || this.acpAllowed.has(name)) return false;
    return (
      this.asks(name) ||
      subAgents.some((r) => new ConfirmGateState(r.providerType, r.confirmTools).asks(name))
    );
  }

  private asks(name: string): boolean {
    if (this.isAcp) return true;
    return this.confirmSet.has(name) || this.confirmPrefixes.some((p) => name.startsWith(p));
  }

  remember(name: string, decision: ConfirmDecision): void {
    if (decision !== 'always') return;
    if (this.isAcp) this.acpAllowed.add(name);
    else this.granted.add(name);
  }
}
