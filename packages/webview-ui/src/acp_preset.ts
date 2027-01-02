import type { AcpAgentPreset, ProviderConfig } from 'caretaker-types';

/** Where caretaker installs binary agents: `<data dir>/acp/<id>/<version>/…`. */
const MANAGED = /[\\/]acp[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]/;

/** `@scope/name@1.2.3` and `name==1.2.3` without the version. */
const bareName = (pkg: string): string => pkg.replace(/(?!^)(@|==).*$/, '');

/** The version in `@scope/name@1.2.3` and `name==1.2.3`, or ''. */
const versionOf = (pkg: string): string => pkg.slice(bareName(pkg).length).replace(/^(@|==)/, '');

/** Where in the arguments of an `npx` or `uvx` command its package is, or -1. */
const packageIndex = (args: string[] = []): number => args.findIndex((a) => !a.startsWith('-'));

/** The package an `npx` or `uvx` command runs, without its version. */
function packageOf(command = '', args: string[] = []): string | undefined {
  const runner = /(?:^|[\\/])(npx|uvx)(?:\.(?:cmd|exe))?$/i.exec(command)?.[1].toLowerCase();
  const pkg = runner && args[packageIndex(args)];
  return pkg ? `${runner} ${bareName(pkg)}` : undefined;
}

/** The registry agent a saved provider runs. The command says it better than the
 *  saved id, since it may have been edited since, and is all that providers saved
 *  before the id have. */
export function acpAgentOf(
  provider: Pick<ProviderConfig, 'command' | 'args' | 'acpAgentId'>,
  agents: AcpAgentPreset[],
): string | undefined {
  const managed = MANAGED.exec(provider.command ?? '')?.[1];
  if (managed && agents.some((a) => a.id === managed)) return managed;
  const pkg = packageOf(provider.command, provider.args);
  const byPackage =
    pkg &&
    agents.find((a) => a.dist && a.dist.kind !== 'binary' && packageOf(a.dist.command, a.dist.args) === pkg);
  return byPackage ? byPackage.id : provider.acpAgentId;
}

/** The version of `agentId` a command points at, when caretaker installed it. */
export function installedVersion(command: string, agentId: string): string | undefined {
  const m = MANAGED.exec(command);
  return m?.[1] === agentId ? m[2] : undefined;
}

/** The numbers of an exact version (`1.2.3`, `1.2.3-preview.4`). Undefined for a
 *  tag or a range, which follow the new versions by themselves. */
function parseVersion(version = ''): { numbers: number[]; preview: boolean } | undefined {
  const m = /^v?(\d+(?:\.\d+)+)(-[\w.-]+)?(?:\+.*)?$/.exec(version);
  return m ? { numbers: m[1].split('.').map(Number), preview: !!m[2] } : undefined;
}

function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.numbers.length, b.numbers.length); i++) {
    const diff = (a.numbers[i] ?? 0) - (b.numbers[i] ?? 0);
    if (diff) return diff > 0;
  }
  return b.preview && !a.preview;
}

export interface AcpUpdate {
  agentId: string;
  from: string;
  to: string;
  /** The arguments with the new version in them. Absent for an agent caretaker
   *  installed: the new one has to be installed, and then the command changes. */
  args?: string[];
}

/** The newer version the registry has for the agent a provider runs, if the
 *  provider is fixed on one. */
export function acpUpdateOf(
  provider: Pick<ProviderConfig, 'type' | 'command' | 'args' | 'acpAgentId'>,
  agents: AcpAgentPreset[],
): AcpUpdate | undefined {
  if (provider.type !== 'acp') return undefined;
  const agent = agents.find((a) => a.id === acpAgentOf(provider, agents));
  if (!agent?.dist) return undefined;
  if (agent.dist.kind === 'binary') {
    const from = installedVersion(provider.command ?? '', agent.id);
    return from && isNewer(agent.version, from) ? { agentId: agent.id, from, to: agent.version } : undefined;
  }
  const args = provider.args ?? [];
  const runs = packageOf(provider.command, args);
  if (!runs || runs !== packageOf(agent.dist.command, agent.dist.args)) return undefined;
  const at = packageIndex(args);
  const latest = agent.dist.args[packageIndex(agent.dist.args)];
  const from = versionOf(args[at]);
  const to = versionOf(latest);
  return isNewer(to, from) ? { agentId: agent.id, from, to, args: args.map((a, i) => (i === at ? latest : a)) } : undefined;
}
