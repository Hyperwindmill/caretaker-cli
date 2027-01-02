// Permission policy for ACP runs: one pure function replaces the per-runner
// tangle (claude-code CLI flags, native tool filtering). Every ACP
// session/request_permission goes through decidePermission; 'ask' is resolved
// by the caller via the ordinary confirm gate.

import type {
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from '@agentclientprotocol/sdk/unstable';
import type { AcpAgentHandle } from './acp_pool.js';
import { commandLineOf, LOOKING_HINT, looksOnly } from './looking_command.js';
import type { ConfirmDecision } from './tools/index.js';

export type AcpPolicyMode = 'interactive' | 'coordinator' | 'unattended' | 'planner' | 'deny-all';

export type AcpRunExtras = {
  /** Permission policy. Default 'interactive' (route to the confirm gate). */
  mode?: AcpPolicyMode;
  /** Planner SDD mode: edits allowed on markdown-only locations. */
  sdd?: boolean;
  /** Extra per-run MCP servers (the task bridge), same shape as claude-code's. */
  extraMcpServers?: Record<string, { type: 'http'; url: string; headers?: Record<string, string> }>;
  /** Docker confinement: 'execute' tool calls are denied (the bridge-injected
   *  run_command tool is the only shell path). */
  docker?: { container: string; workdir: string };
  /** Caretaker's supervisor answers the requests, so the agent must make them
   *  instead of using an automatic mode of its own. In a run nobody attends,
   *  what the policy would allow goes to it. */
  supervised?: boolean;
  /** The agent is the supervisor, and this is its session, ready for its one
   *  question (`openAcpJudge`). The run closes it, and an abort does so at once. */
  judge?: AcpAgentHandle;
  /** What a tool of caretaker's own answered to a call, when the host served it:
   *  it stands in place of what the agent reports, which may be a summary. */
  ownAnswer?: (name: string, args: unknown) => string | undefined;
};

/** A chat: someone is there to be asked and told. */
export const isChatMode = (mode: AcpPolicyMode | undefined): boolean => !mode || mode === 'interactive' || mode === 'coordinator';

export type PermissionDecision = 'allow' | 'deny' | 'ask';

/** Kinds a planner must never perform. 'other' stays allowed on purpose:
 *  MCP tool calls (task_submit_plan, task_get_state) surface as 'other'. */
const PLANNER_DENIED_KINDS = new Set(['edit', 'delete', 'move', 'execute']);
/** Kinds a chat that coordinates never asks about: they only look. */
const LOOKING_KINDS = new Set(['read', 'search', 'think', 'fetch']);

/** A shell call that only looks, for the agents that have no other way to list
 *  a folder or search in files (Antigravity). */
const isLooking = (call: RequestPermissionRequest['toolCall']): boolean => {
  const line = call.kind === 'execute' ? commandLineOf(call.rawInput) : undefined;
  return line !== undefined && looksOnly(line);
};

export function decidePermission(
  req: RequestPermissionRequest,
  extras: AcpRunExtras,
): PermissionDecision {
  const decision = policyDecision(req, extras);
  return decision === 'allow' && extras.supervised ? 'ask' : decision;
}

function policyDecision(req: RequestPermissionRequest, extras: AcpRunExtras): PermissionDecision {
  const mode = extras.mode ?? 'interactive';
  const kind = req.toolCall.kind ?? 'other';
  // Docker confinement outranks every mode: shell goes through run_command or dies.
  if (extras.docker && kind === 'execute') return 'deny';
  switch (mode) {
    case 'deny-all':
      return 'deny';
    case 'unattended':
      return 'allow';
    case 'planner': {
      if (isLooking(req.toolCall)) return 'allow';
      if (!PLANNER_DENIED_KINDS.has(kind)) return 'allow';
      if (extras.sdd && kind === 'edit') {
        const locations = req.toolCall.locations ?? [];
        if (locations.length > 0 && locations.every((l) => l.path.endsWith('.md'))) return 'allow';
      }
      return 'deny';
    }
    // The planner's limits, with the user there to answer for the rest.
    case 'coordinator':
      if (isLooking(req.toolCall)) return 'allow';
      return PLANNER_DENIED_KINDS.has(kind) ? 'deny' : LOOKING_KINDS.has(kind) ? 'allow' : 'ask';
    case 'interactive':
      return 'ask';
  }
}

/** What an agent is told that ended its turn because the policy refused a call
 *  (Antigravity does): it was given the refusal as the user's. Undefined where
 *  the run is not to go on. */
export function refusalNote(req: RequestPermissionRequest, extras: AcpRunExtras): string | undefined {
  if (extras.mode === 'deny-all') return undefined;
  const why =
    extras.docker && req.toolCall.kind === 'execute'
      ? "Commands run in the project's container, through the run_command tool of caretaker's MCP server: use that one."
      : `Here you can read, but not change files nor run commands that do more than read. ${LOOKING_HINT}`;
  return `<caretaker-notice>\nYour last call was refused by a rule of caretaker, not by the user, who has not seen it. ${why} Do not repeat the refused call; go on with the user's request in a way that is allowed, or say what you could not do.\n</caretaker-notice>`;
}

/** Map a gate decision onto the agent-provided options. Fail-safe: when no
 *  matching option exists, respond 'cancelled' (never invent an optionId). */
export function buildPermissionResponse(
  options: PermissionOption[],
  decision: ConfirmDecision | 'deny',
): RequestPermissionResponse {
  const pick = (kinds: string[]) =>
    kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean);
  const opt =
    decision === 'reject' || decision === 'deny'
      ? pick(['reject_once', 'reject_always'])
      : decision === 'always'
        ? pick(['allow_always', 'allow_once'])
        : pick(['allow_once', 'allow_always']);
  return opt
    ? { outcome: { outcome: 'selected', optionId: opt.optionId } }
    : { outcome: { outcome: 'cancelled' } };
}

/** Role restrictions + task-bridge wiring for autonomous task runs — the ACP
 *  mirror of claudeCodeTaskExtras. */
export function acpTaskExtras(p: {
  planning: boolean;
  sdd: boolean;
  bridge?: { url: string; token: string };
  docker?: { container: string; workdir: string };
  supervised?: boolean;
}): AcpRunExtras {
  const extraMcpServers = p.bridge
    ? {
        task: {
          type: 'http' as const,
          url: p.bridge.url,
          headers: { Authorization: `Bearer ${p.bridge.token}` },
        },
      }
    : undefined;
  return { mode: p.planning ? 'planner' : 'unattended', sdd: p.sdd, extraMcpServers, docker: p.docker, supervised: p.supervised };
}

/** Session modes in which an agent asks before it changes anything, by the
 *  ids the known ACP agents use (Codex `read-only`; Claude Code and Gemini
 *  `default`), in order of preference. */
export const ASKING_MODES = ['read-only', 'default'];

/** The session mode of a chat: the one the user pinned, but for an agent with an
 *  automatic mode of its own (Claude Code `auto`, where a session also starts
 *  when nobody chose) `default` while caretaker's supervisor is on: one or the
 *  other judges, never both. Undefined = the one the session started in. */
export function chatModeId(
  pinned: string | undefined,
  supervised: boolean | undefined,
  modes: { availableModes: { id: string }[] } | null | undefined,
): string | undefined {
  const has = (id: string) => modes?.availableModes.some((m) => m.id === id);
  const automatic = !pinned || pinned === 'auto';
  return supervised && automatic && has('auto') && has('default') ? 'default' : pinned || undefined;
}

/** The session mode a confined run (`planner`, `coordinator`, `deny-all`) must switch the
 *  agent to, or null when it is already there or advertises none we know.
 *  The policy only answers permission requests: an agent left in a mode that
 *  never asks (Claude Code `auto`, `bypassPermissions`) writes unseen. */
export function confinedModeId(
  modes: { currentModeId: string; availableModes: { id: string }[] } | null | undefined,
): string | null {
  if (!modes) return null;
  const id = ASKING_MODES.find((m) => modes.availableModes.some((a) => a.id === m));
  return id && id !== modes.currentModeId ? id : null;
}
