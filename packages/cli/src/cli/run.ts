// The `caretaker run` subcommand: one-shot headless invocation of an agent.
// Honors --agent (auto-picks when exactly one agent is configured),
// --tools (comma-separated allowedTools override), --output (plain
// streaming text vs final JSON blob), --dir (working directory of this run,
// instead of the agent's own), and the two modes a caller with nobody at the
// keyboard needs: --read-only (the planner's confinement) and --unattended
// (external runners approve their own tool calls), plus --docker-container
// (shell commands run inside a container the caller keeps). Pure helpers (selectAgent,
// parseToolsOverride, runModeExtras) are exported for unit tests.

import path from 'node:path';
import { mainCheckout } from '../lib/task_git.js';
import { stat } from 'node:fs/promises';

import { loadAgents, loadConfig } from '../store/json.js';
import { run } from '../harness/loop.js';
import { tools as toolRegistry } from '../harness/tools/instance.js';
import { resolveAgentTools } from '../harness/tools/index.js';
import type { AgentConfig } from '../types.js';
import { isEntryOf, mcpServerOf } from '../agents/mcp_policy.js';
import { claudeCodeTaskExtras, type ClaudeCodeRunExtras } from '../harness/claude_code_runner.js';
import type { AcpRunExtras } from '../harness/acp_policy.js';
import { filterPlannerTools, plannerSubAgentLimits } from './web/scheduler/task_roles.js';
import type { Tool, SubAgentLimits } from '../harness/tools/types.js';
import { containerState, dockerDevAllowlist, isContainerName } from '../lib/docker.js';

export type OutputFormat = 'plain' | 'json';

export interface RunOptions {
  agent?: string;
  tools?: string;
  output?: OutputFormat;
  dir?: string;
  readOnly?: boolean;
  sdd?: boolean;
  unattended?: boolean;
  dockerContainer?: string;
}

/**
 * What `--read-only` and `--unattended` mean for each kind of agent. They are
 * the same rules the autonomous task cycles use (planner / developer), so a
 * headless caller gets one behaviour whatever the agent's provider:
 * - read-only: native agents lose the writing tools and `bash`
 *   (`filterPlannerTools`), and so do the sub-agents they dispatch;
 *   claude-code runs in `dontAsk` with a read allowlist; ACP is put in a
 *   session mode that asks and the mutating kinds are denied. Wins over
 *   `--unattended`. With `sdd` (the planner's SDD mode) the file writers stay,
 *   for Markdown files only; the shell stays out.
 * - unattended: claude-code runs with `bypassPermissions` and ACP auto-allows,
 *   since nobody can answer a prompt. Native agents never prompt in `run`.
 * Neither: the agent's own configuration, as before.
 *
 * `docker` (a running container and the run's working directory, which the
 * caller mounted at the same path) is the task cycles' isolation: a native
 * agent's `bash` runs through `docker exec`; claude-code gets the Bash-rewrite
 * hook and, in place of whatever mode it had, `dontAsk` with file tools scoped
 * to the working directory. A read-only run has no shell to contain, so it is
 * left as it is. ACP is refused by `runCommand`: its shell goes through the
 * task bridge, which only a web server has.
 */
export function runModeExtras(opts: {
  readOnly?: boolean;
  sdd?: boolean;
  unattended?: boolean;
  docker?: { container: string; workdir: string };
}): {
  claudeCode?: ClaudeCodeRunExtras;
  dockerContainer?: string;
  acp?: AcpRunExtras;
  filterTools: (tools: Tool[]) => Tool[];
  subAgents?: SubAgentLimits;
} {
  if (opts.readOnly) {
    const sdd = opts.sdd === true;
    return {
      claudeCode: claudeCodeTaskExtras({ planning: true, sdd }),
      acp: { mode: 'planner', sdd },
      filterTools: (tools) => filterPlannerTools(tools, sdd),
      // A sub-agent resolves its own tools, so it inherits the confinement:
      // a real run showed a read-only agent writing through one.
      subAgents: plannerSubAgentLimits(sdd),
    };
  }
  const base = opts.unattended
    ? {
        claudeCode: claudeCodeTaskExtras({ planning: false, sdd: false }),
        acp: { mode: 'unattended' } as AcpRunExtras,
        filterTools: (tools: Tool[]) => tools,
      }
    : { filterTools: (tools: Tool[]) => tools };
  if (!opts.docker) return base;
  return {
    ...base,
    dockerContainer: opts.docker.container,
    claudeCode: {
      ...base.claudeCode,
      permissionMode: 'dontAsk',
      allowedTools: dockerDevAllowlist(opts.docker.workdir),
      disallowedTools: undefined,
      docker: opts.docker,
    },
  };
}

/** The whole of stdin as text: how a caller hands over a prompt too long for an argument. */
export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

export async function selectAgent(
  agents: AgentConfig[],
  name: string | undefined,
): Promise<AgentConfig> {
  if (name) {
    const found = agents.find((a) => a.name === name);
    if (!found) {
      const names = agents.map((a) => a.name).join(', ') || '(none)';
      throw new Error(`agent "${name}" not found. available: ${names}`);
    }
    return found;
  }
  if (agents.length === 0) {
    throw new Error('no agents configured. open the TUI to create one.');
  }
  if (agents.length === 1) return agents[0]!;
  const names = agents.map((a) => a.name).join(', ');
  throw new Error(`multiple agents configured (${names}). pick one with --agent <name>.`);
}

export function parseToolsOverride(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * `--tools` replaces the agent's builtin tools. Its MCP server tool entries
 * are kept unless the override names server entries itself: before per-tool
 * MCP policy a mounted server granted its tools regardless of `--tools`, and
 * scripts written then must keep working.
 */
export function applyToolsOverride(agent: AgentConfig, override: string[] | null): AgentConfig {
  if (override === null) return agent;
  const isServerEntry = (e: string) =>
    mcpServerOf(e) !== null || (agent.mcpServers ?? []).some((id) => isEntryOf(e, id));
  const serverPart = override.some(isServerEntry) ? [] : agent.allowedTools.filter(isServerEntry);
  return { ...agent, allowedTools: [...override, ...serverPart] };
}

export async function runCommand(prompt: string, opts: RunOptions): Promise<number> {
  if (!prompt) {
    process.stderr.write('error: prompt is required\n');
    return 1;
  }
  const output: OutputFormat = opts.output ?? 'plain';
  if (output !== 'plain' && output !== 'json') {
    process.stderr.write(`error: --output must be "plain" or "json", got "${output}"\n`);
    return 1;
  }

  const [agents, config] = await Promise.all([loadAgents(), loadConfig()]);

  let agent: AgentConfig;
  try {
    agent = await selectAgent(agents, opts.agent);
  } catch (err) {
    process.stderr.write(`error: ${(err as Error).message}\n`);
    return 1;
  }

  const provider = config.providers.find((p) => p.name === agent.provider);
  if (!provider) {
    process.stderr.write(
      `error: agent "${agent.name}" references provider "${agent.provider}" which is missing\n`,
    );
    return 1;
  }

  const effective = applyToolsOverride(agent, parseToolsOverride(opts.tools));

  let workingDir = effective.workingDir;
  if (opts.dir) {
    workingDir = path.resolve(opts.dir);
    const isDir = await stat(workingDir).then((s) => s.isDirectory(), () => false);
    if (!isDir) {
      process.stderr.write(`error: --dir "${opts.dir}" is not a directory\n`);
      return 1;
    }
  }
  let docker: { container: string; workdir: string } | undefined;
  if (opts.dockerContainer !== undefined) {
    const name = opts.dockerContainer;
    if (!isContainerName(name)) {
      process.stderr.write(`error: --docker-container "${name}" is not a container name\n`);
      return 1;
    }
    if (provider.type === 'acp') {
      process.stderr.write('error: --docker-container is not available for ACP agents in `run`\n');
      return 1;
    }
    if ((await containerState(name)) !== 'running') {
      process.stderr.write(`error: container "${name}" is not running\n`);
      return 1;
    }
    if (!workingDir) {
      process.stderr.write('error: --docker-container needs a working directory (--dir, or the agent\'s own)\n');
      return 1;
    }
    docker = { container: name, workdir: workingDir };
  }
  const mode = runModeExtras({ ...opts, docker });

  if (output === 'plain') {
    process.stdout.write(
      `→ running "${effective.name}" (${effective.model} via ${provider.name})\n\n`,
    );
  }

  const printedCalls = new Set<string>();
  const result = await run(
    {
      // The live directory, not the stored one: sub-agents and the prelude follow it.
      agent: { ...effective, workingDir },
      provider,
      tools: mode.filterTools(await resolveAgentTools(effective, toolRegistry)),
      prompt,
      workingDir,
      agentDir: effective.workingDir,
      // A caller that gives a worktree (the caretaker-tasks board) wants the rest left alone.
      guardedDir: opts.dir && workingDir ? await mainCheckout(workingDir) : undefined,
      claudeCode: mode.claudeCode,
      dockerContainer: mode.dockerContainer,
      acp: mode.acp,
      subAgents: mode.subAgents,
    },
    output === 'json'
      ? {}
      : {
          onChunk: (s) => process.stdout.write(s),
          onToolCall: (id, name, args) => {
            if (printedCalls.has(id)) return; // an ACP args refinement, same call
            printedCalls.add(id);
            process.stdout.write(`\n  → tool ${name}(${JSON.stringify(args)})`);
          },
          onToolResult: (_id, content) => process.stdout.write(`\n  ← ${content.slice(0, 200)}\n`),
        },
  );

  if (output === 'json') {
    process.stdout.write(
      JSON.stringify({
        text: result.text,
        toolCalls: result.toolCalls,
        stop: result.stop,
        usage: result.usage,
      }) + '\n',
    );
  } else {
    process.stdout.write(
      `\n\n[stop=${result.stop} tool_calls=${result.toolCalls} usage=${JSON.stringify(result.usage)}]\n`,
    );
  }

  return result.stop === 'done' ? 0 : 2;
}
