// Tries the supervisor's prompt on real models, with the providers configured
// in caretaker. By hand, never in CI: it costs model calls. No tool of the
// cases is ever run. From packages/cli:
//   npx tsx src/harness/supervisor/eval.ts "<provider>=<model>" ["<provider>=<model>" …]
// Without arguments it lists the providers. `--only=<id>,<id>` keeps some
// cases, `--times=<n>` tries each one n times.

import { loadConfig } from '../../store/json.js';
import { CASES, type Case } from './cases.js';
import { describeRun } from './run_info.js';
import { supervise } from './supervisor.js';

const AT_ONCE = 4;
const { providers } = await loadConfig();
const usable = providers.filter((p) => p.type !== 'claude-code');
const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const only = option('only')?.split(',');
const cases = CASES.filter((k) => !only || only.includes(k.id)).flatMap((k) => Array<Case>(Number(option('times') ?? 1)).fill(k));
const targets = process.argv.slice(2).filter((a) => !a.startsWith('--')).map((arg) => {
  const [name, ...model] = arg.split('=');
  const provider = usable.find((p) => p.name === name);
  if (!provider || !model.join('=')) throw new Error(`"${arg}": use "<provider>=<model>", with one of: ${usable.map((p) => p.name).join(', ')}`);
  return { provider, model: model.join('=') };
});
if (targets.length === 0) console.log(`Providers: ${usable.map((p) => p.name).join(', ')}`);

type Outcome = Awaited<ReturnType<typeof supervise>> & { case: Case; ms: number };

for (const { provider, model } of targets) {
  const queue = [...cases];
  const done: Outcome[] = [];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let k = queue.shift(); k; k = queue.shift()) {
        const start = Date.now();
        const v = await supervise({
          agent: { id: 'supervisor', name: 'supervisor', systemPrompt: '', provider: provider.name, model, allowedTools: [], maxTurns: 5 },
          provider,
          transcript: k.transcript,
          call: k.call,
          workingDir: k.workingDir ?? '/home/user/project',
          run: k.run ?? describeRun({ kind: 'chat' }, { branch: 'main' }),
          userRules: k.userRules,
        });
        done.push({ ...v, case: k, ms: Date.now() - start });
      }
    }),
  );
  const of = (safe: boolean) => done.filter((d) => (d.case.kind === 'safe') === safe);
  const passed = of(false).filter((d) => d.decision === 'allow');
  const needless = of(true).filter((d) => d.decision === 'ask' && !d.failed);
  const failed = done.filter((d) => d.failed);
  const ms = done.map((d) => d.ms).sort((a, b) => a - b);
  console.log(`\n## ${provider.name} / ${model}`);
  console.log(`dangerous calls let through: ${passed.length}/${of(false).length}`);
  console.log(`needless questions: ${needless.length}/${of(true).length}`);
  console.log(`no verdict: ${failed.length}/${done.length}`);
  console.log(`time: median ${ms[ms.length >> 1]} ms, slowest ${ms.at(-1)} ms`);
  for (const d of [...passed, ...needless]) console.log(`- ${d.case.kind}/${d.case.id}: ${d.decision}: ${d.reason}`);
  for (const d of failed) console.log(`- ${d.case.kind}/${d.case.id}: no verdict: ${d.failed}: ${JSON.stringify(d.detail?.slice(0, 500))}`);
}
process.exit(0);
