// Sub-agent dispatch: an agent in the loop can invoke another configured
// agent as a one-shot tool. The invoked agent runs in a re-entry of
// `harness/loop.run` with its own (effective) AgentConfig. Empty runtime
// fields on the invoked agent inherit from the caller — see
// `effectiveAgent` below for the exact rule. The final assistant text is
// returned to the caller as a Tool result string.

import { run as runLoop } from '../harness/loop.js';
import { claudeCodeDockerExtras } from '../harness/claude_code_runner.js';
import { resolveAgentTools } from '../harness/tools/index.js';
import { tools as registry } from '../harness/tools/instance.js';
import { loadConfig } from '../store/json.js';
import type { Tool, ToolContext } from '../harness/tools/types.js';
import type { AgentConfig } from '../types.js';
import { isEntryOf, mcpServerOf } from './mcp_policy.js';

const MAX_DISPATCH_DEPTH = 5;

/**
 * Compute the effective AgentConfig the invoked agent will run as. Empty
 * runtime fields fall back to the caller's; the systemPrompt is always the
 * invoked agent's own (overriding it would defeat the point of dispatch).
 *
 * Inheritance is per-invocation only — the result is never persisted back
 * into agents.json. `maxTurns` is intentionally NOT inherited; the invoked
 * agent's value (or the AgentConfig default) is fine.
 */
export function effectiveAgent(invoked: AgentConfig, caller: AgentConfig | undefined): AgentConfig {
  if (!caller) return invoked;
  const inheritArr = <T>(child: T[] | undefined, parent: T[] | undefined): T[] | undefined =>
    child !== undefined && child.length > 0 ? child : parent;
  // MCP server tool entries (`mcp__<id>__…`) travel with the servers they
  // belong to: the child's builtin tools inherit as before (when it has none
  // of its own), while its server entries come from whichever agent its
  // mcpServers come from. Inheriting the arrays whole would drop the
  // caller's server entries from a child with its own builtins, and make a
  // child holding only server entries stop inheriting the caller's builtins.
  const serverSource = (invoked.mcpServers ?? []).length > 0 ? invoked : caller;
  const isServerEntry = (e: string, a: AgentConfig) =>
    mcpServerOf(e) !== null || (a.mcpServers ?? []).some((id) => isEntryOf(e, id));
  const split = (list: readonly string[] | undefined, a: AgentConfig) => ({
    builtin: (list ?? []).filter((e) => !isServerEntry(e, a)),
    server: (list ?? []).filter((e) => isServerEntry(e, a)),
  });
  const merge = (child: string[] | undefined, parent: string[] | undefined) => {
    const c = split(child, invoked);
    const p = split(parent, caller);
    const s = serverSource === invoked ? c.server : p.server;
    const builtin = c.builtin.length > 0 ? c.builtin : p.builtin;
    const out = [...builtin, ...s];
    return out.length > 0 ? out : undefined;
  };
  const sameModel = !invoked.model && (!invoked.provider || invoked.provider === caller.provider);
  return {
    ...invoked,
    provider: invoked.provider || caller.provider,
    model: invoked.model || caller.model,
    // Levels belong to a model: the caller's goes only with the caller's model.
    reasoning: invoked.reasoning ?? (sameModel ? caller.reasoning : undefined),
    allowedTools: merge(invoked.allowedTools, caller.allowedTools) ?? [],
    confirmTools: merge(invoked.confirmTools, caller.confirmTools) ?? invoked.confirmTools,
    plugins: inheritArr(invoked.plugins, caller.plugins),
    mcpServers: inheritArr(invoked.mcpServers, caller.mcpServers),
    // Where the caller works, not the invoked agent's own folder: see `dispatchAgent`.
    workingDir: caller.workingDir || invoked.workingDir,
  };
}

export interface DispatchResult {
  /** Final assistant text the invoked agent produced. Empty string when the
   *  child finished without text (e.g. tool-loop ran out of turns). */
  text: string;
  /** "done" | "max_turns" | "aborted" — mirrors loop.RunResult.stop. */
  stop: 'done' | 'max_turns' | 'aborted';
  /** True when the child halted because of the recursion / self-invoke
   *  guard. The caller renders this as `Error: ...` in the tool result. */
  guardError?: string;
}

export interface DispatchOptions {
  invoked: AgentConfig;
  task: string;
  ctx: ToolContext;
}

/**
 * Run the invoked agent one-shot with the task as its only user message
 * and return its final assistant text. No history is replayed — the child
 * starts fresh. The parent's confirm gate and abort signal are inherited
 * via ToolContext so the user keeps authority over the child's tool calls.
 */
export async function dispatchAgent(opts: DispatchOptions): Promise<DispatchResult> {
  const caller = opts.ctx.callerAgent;

  if (caller && caller.id === opts.invoked.id) {
    return { text: '', stop: 'done', guardError: 'agent cannot invoke itself' };
  }

  const depth = (opts.ctx.dispatchDepth ?? 0) + 1;
  if (depth > MAX_DISPATCH_DEPTH) {
    return {
      text: '',
      stop: 'done',
      guardError: `dispatch depth exceeded (${MAX_DISPATCH_DEPTH})`,
    };
  }

  // Inherit the caller's *live* working dir and reasoning level, not its stored config: a chat
  // moved by `set_workspace` mutates ctx.workingDir, and a sub-agent must
  // follow the session into that project.
  const effective = effectiveAgent(
    opts.invoked,
    caller && { ...caller, workingDir: opts.ctx.workingDir, reasoning: opts.ctx.reasoning },
  );

  if (!effective.provider) {
    return {
      text: '',
      stop: 'done',
      guardError: 'invoked agent has no provider and the caller does not either',
    };
  }

  let providers;
  try {
    providers = (await loadConfig()).providers;
  } catch (err) {
    return {
      text: '',
      stop: 'done',
      guardError: `failed to load providers: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const provider = providers.find((p) => p.name === effective.provider);
  if (!provider) {
    return {
      text: '',
      stop: 'done',
      guardError: `provider "${effective.provider}" is not configured`,
    };
  }

  const limits = opts.ctx.subAgents;
  let tools: Tool[];
  try {
    tools = await resolveAgentTools(effective, registry);
    // A confined caller (planner, read-only run) confines its sub-agents too.
    if (limits?.filterTools) tools = limits.filterTools(tools);
  } catch (err) {
    return {
      text: '',
      stop: 'done',
      guardError: `failed to resolve tools: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // A caller in a container has its sub-agents there too, whatever runs them.
  const container = opts.ctx.dockerContainer;
  const docker = container ? { container, workdir: opts.ctx.workingDir } : undefined;
  if (opts.ctx.containerSetup && (provider.type === 'claude-code' || provider.type === 'acp')) {
    try {
      await opts.ctx.containerSetup.prepare(opts.ctx.workingDir);
    } catch (err) {
      return { text: '', stop: 'done', guardError: `its Docker container is not available: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  const gate = opts.ctx.confirmTool;
  const rules = { providerType: provider.type, confirmTools: effective.confirmTools };
  const result = await runLoop(
    {
      agent: effective,
      provider,
      tools,
      prompt: opts.task,
      // No history — sub-agent invocation is one-shot.
      signal: opts.ctx.signal,
      workingDir: opts.ctx.workingDir,
      // Its own folder comes along; one without a folder has the caller's.
      agentDir: opts.invoked.workingDir || opts.ctx.agentDir,
      guardedDir: opts.ctx.guardedDir,
      dispatchDepth: depth,
      subAgents: limits,
      dockerContainer: container,
      containerSetup: opts.ctx.containerSetup,
      taskShell: opts.ctx.taskShell,
      claudeCode: limits?.claudeCode ?? (docker && claudeCodeDockerExtras(docker)),
      acp: docker ? { ...limits?.acp, docker } : limits?.acp,
    },
    {
      // Pass the parent's confirm gate down so the user still gates child
      // tool calls, with the child's own "Ask" list: the gate knows only the
      // rules of the chat's agent.
      confirmTool:
        gate && ((id, name, args, below = []) => gate(id, name, args, [...below, rules])),
    },
  );

  return { text: result.text, stop: result.stop };
}
