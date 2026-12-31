import type { AcpAgentPreset, ProviderConfig } from 'caretaker-types';

/** Where caretaker installs binary agents: `<data dir>/acp/<id>/<version>/…`. */
const MANAGED = /[\\/]acp[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]/;

/** `@scope/name@1.2.3` and `name==1.2.3` without the version. */
const bareName = (pkg: string): string => pkg.replace(/(?!^)(@|==).*$/, '');

/** The package an `npx` or `uvx` command runs, without its version. */
function packageOf(command = '', args: string[] = []): string | undefined {
  const runner = /(?:^|[\\/])(npx|uvx)(?:\.(?:cmd|exe))?$/i.exec(command)?.[1].toLowerCase();
  const pkg = runner && args.find((a) => !a.startsWith('-'));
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
