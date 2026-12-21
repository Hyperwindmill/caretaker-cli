// Run: node --test plugin/claude-code/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLES, MAX_CHAIN, MAX_REVIEW_ROUNDS, progress, clock, byCreated, activationStatus, reviewRound, extraModels, BASE_MODELS,
  cyclePrompt, cycleCommand as cycleArgv, startPlan, winArg, pickProgram, runSeconds, cycleOutcome, cycleEnd, nextTask, roleAgent,
  maxCycles, busyNow, runBlock, holdDir, isClaudeProject, projectBrief, CLAUDE_PROJECT,
  parseAnswer, caretakerResult, caretakerAgents, plannedChecklist,
  dockerImage, containerName, containerPath, dockerRunArgs, dockerExecArgs, dockerBlock, dockerHookSettings, dockerAllowlist, DOCKER_HOOK_SCRIPT,
  slimEvent, transcriptItems, parseTranscript, toolSummary, transcriptPath, MAX_RESULT, OUTCOME_LABELS,
  taskBranch, worktreePath, workDir, commitMessage, commandList, bootstrapError, teardownNote, gitEnd,
} from '../skills/board-setup/board/rules.js';

// The launch as one line, for the tests that only look for a flag.
const cycleCommand = (...a) => { const c = cycleArgv(...a); return [c.cmd, ...c.args].join(' '); };

test('the status picks the role', () => {
  assert.deepEqual(ROLES, { planning: 'planner', active: 'developer', reviewing: 'reviewer' });
});

test('byCreated sorts messages oldest first, one with no createdAt before the others', () => {
  const a = { id: 'a', createdAt: '2026-01-01T10:00:00.000Z' };
  const b = { id: 'b', createdAt: '2026-01-02T09:30:00.000Z' };
  const c = { id: 'c', createdAt: '2026-03-15T08:00:00.000Z' };
  assert.deepEqual([c, a, b].sort(byCreated), [a, b, c]);
  const undated = { id: 'undated' };
  assert.deepEqual([c, undated, a, b].sort(byCreated), [undated, a, b, c]);
});

test('progress leaves skipped items out', () => {
  assert.equal(progress({ checklist: [{ status: 'done' }, { status: 'pending' }, { status: 'skipped' }, null] }), '1/2 done');
  assert.equal(progress({}), '');
});

test('the clock shows elapsed milliseconds as mm:ss', () => {
  assert.equal(clock(0), '00:00');
  assert.equal(clock(999), '00:00');
  assert.equal(clock(60000), '01:00');
  assert.equal(clock(61900), '01:01');
  assert.equal(clock(754000), '12:34');
});

test('activation goes to planning only when planning is on and no plan exists', () => {
  assert.equal(activationStatus({}, []), 'planning');
  assert.equal(activationStatus({}, [{ type: 'chat' }]), 'planning');
  assert.equal(activationStatus({}, [{ type: 'plan' }]), 'active');
  assert.equal(activationStatus({ planningEnabled: false }, []), 'active');
});

test('the review round is derived from the review messages', () => {
  assert.equal(reviewRound([]), 1);
  assert.equal(reviewRound([{ type: 'review' }, { type: 'handoff' }, { type: 'review' }]), 3);
});

test('extra models: valid, new, labelled', () => {
  const config = { additionalModelOptionsCache: [
    { value: 'claude-x-1[1m]', label: 'X one' },
    { value: 'opus', label: 'dup' },
    { value: 'bad value; rm', label: 'no' },
    { value: 'plain' },
    null,
  ] };
  assert.deepEqual(extraModels(config, BASE_MODELS), [['claude-x-1[1m]', 'X one'], ['plain', 'plain']]);
  assert.deepEqual(extraModels({}, BASE_MODELS), []);
});

test('the prompt carries the task, the notes in order given, and the role brief', () => {
  const task = { id: 'web-3', title: 'Fix it', objective: 'Make it work', checklist: [{ id: 'c1', text: 'step', status: 'pending' }, null] };
  const messages = [
    { type: 'plan', role: 'assistant', agentLabel: 'planner · opus', content: 'THE PLAN', createdAt: 't1' },
    { type: 'system', role: 'system', content: 'HIDDEN' },
    { type: 'chat', role: 'user', content: 'DO NOT RUN TESTS', createdAt: 't2' },
  ];
  const text = cyclePrompt('reviewer', task, messages, 2);
  assert.match(text, /task web-3: Fix it/);
  assert.match(text, /## Objective\nMake it work/);
  assert.match(text, /- \[c1\] \(pending\) step/);
  assert.match(text, /### planner · opus \(plan, t1\)\nTHE PLAN\n\n### Owner \(chat, t2\)\nDO NOT RUN TESTS/);
  assert.doesNotMatch(text, /HIDDEN/);
  assert.match(text, new RegExp(`review round 2 of ${MAX_REVIEW_ROUNDS}`));
  assert.match(cyclePrompt('developer', {}, [], 1), /\(none written\)[\s\S]*\(none\)[\s\S]*\(none yet\)[\s\S]*You are the developer/);
  assert.match(cyclePrompt('planner', {}, [], 1), /You are the planner/);
  // Only bypassPermissions lets a Claude Code developer run commands; a Caretaker agent has its own tools.
  assert.match(cyclePrompt('developer', {}, [], 1, null, { permissionMode: '' }), /shell commands are refused/);
  assert.doesNotMatch(cyclePrompt('developer', {}, [], 1, null, { permissionMode: 'bypassPermissions' }), /shell commands are refused/);
  assert.doesNotMatch(cyclePrompt('developer', {}, [], 1, null, { permissionMode: 'auto' }), /shell commands are refused/);
  assert.match(cycleCommand('developer', { permissionMode: 'auto' }, null), /--permission-mode auto/);
  assert.doesNotMatch(cyclePrompt('developer', {}, [], 1, { runner: 'caretaker' }, {}), /shell commands are refused/);
  // Its own task tools know nothing of a board task.
  assert.match(cyclePrompt('developer', {}, [], 1, { runner: 'caretaker' }, {}), /not in your task store/);
  assert.doesNotMatch(cyclePrompt('developer', {}, [], 1, null, {}), /not in your task store/);
  assert.doesNotMatch(cyclePrompt('reviewer', {}, [], 1, null, {}), /shell commands are refused/);
});

test('the command line: permission mode for the developer, allowlists for the others', () => {
  const dev = cycleCommand('developer', { model: 'opus', permissionMode: 'bypassPermissions' });
  assert.match(dev, /^claude -p --output-format stream-json --verbose --no-session-persistence --permission-mode bypassPermissions --model opus --json-schema \{/);
  assert.match(cycleCommand('developer', { permissionMode: 'nonsense', model: "x'; rm -rf" }), /--permission-mode acceptEdits --json-schema/);
  const planner = cycleCommand('planner', { model: 'sonnet', permissionMode: 'bypassPermissions' });
  assert.match(planner, /--permission-mode dontAsk --allowedTools Read Glob Grep --model sonnet/);
  const reviewer = cycleCommand('reviewer', { model: 'sonnet', reviewerModel: 'haiku' });
  assert.match(reviewer, /Grep Bash\(git status:\*\) Bash\(git diff:\*\) Bash\(git log:\*\) Bash\(git show:\*\) --model haiku/);
  assert.equal(runSeconds({}), 900);
  assert.equal(runSeconds({ maxRunSeconds: 0 }), 900);
  assert.equal(runSeconds({ maxRunSeconds: 60 }), 60);
});

test('the role picks the agent: its own, else the developer one, else none', () => {
  const agents = new Map([['d', { name: 'Dev' }], ['r', { name: 'Rev' }]]);
  const project = { agentId: 'd', plannerAgentId: 'gone', reviewerAgentId: 'r' };
  assert.equal(roleAgent('developer', project, agents).name, 'Dev');
  assert.equal(roleAgent('planner', project, agents).name, 'Dev');
  assert.equal(roleAgent('reviewer', project, agents).name, 'Rev');
  assert.equal(roleAgent('reviewer', { reviewerAgentId: '', agentId: 'gone' }, agents), null);
  assert.equal(roleAgent('developer', { reviewerAgentId: 'r' }, agents), null);
});

test('the command line with an agent: its model and instructions, not the project\'s old models', () => {
  const project = { model: 'opus', plannerModel: 'haiku' };
  const line = cycleCommand('planner', project, { model: 'sonnet', prompt: "  Be brief. Don't guess.  " });
  assert.match(line, /Grep --model sonnet --append-system-prompt Be brief\. Don't guess\. --json-schema/);
  // The instructions are one argument, as written: nothing is quoted because nothing is a shell line.
  const argv = cycleArgv('planner', project, { model: 'sonnet', prompt: "Line one.\nDon't \"guess\"." }).args;
  assert.equal(argv[argv.indexOf('--append-system-prompt') + 1], "Line one.\nDon't \"guess\".");
  const bare = cycleCommand('developer', project, { model: '', prompt: ' ' });
  assert.doesNotMatch(bare, /--model|--append-system-prompt/);
  assert.match(cycleCommand('planner', project, null), /--model haiku/);
});

test('the thread label names the agent when there is one', () => {
  const end = cycleEnd(cyc({ agentName: 'Careful dev', result: result({ handoff: 'h', status: 'active' }) }), task, '', 'NOW', '');
  assert.equal(end.message.agentLabel, 'Careful dev · m');
});

test('a Caretaker agent: its own command line, instructions and answer format in the prompt', () => {
  const agent = { runner: 'caretaker', caretakerAgent: "Dev's agent", prompt: 'Be brief.' };
  assert.deepEqual(cycleArgv('developer', { model: 'opus', permissionMode: 'plan' }, agent), { cmd: 'caretaker-cli', args: ['run', '-', '--agent', "Dev's agent", '--output', 'json', '--dir', '.', '--unattended'] });
  assert.match(cycleCommand('planner', {}, agent), /--dir \. --read-only$/);
  assert.match(cycleCommand('reviewer', {}, agent), /--unattended$/);
  const text = cyclePrompt('developer', { id: 't-1' }, [], 1, agent);
  assert.match(text, /## Your own instructions\nBe brief\.\n\n## Format of your answer\n[\s\S]*"required":\["handoff","status"\]/);
  assert.doesNotMatch(cyclePrompt('developer', { id: 't-1' }, [], 1, { runner: 'claude', prompt: 'Be brief.' }), /Your own instructions|Format of your answer/);
});

test('the answer of a Caretaker agent is found in its reply', () => {
  assert.deepEqual(parseAnswer('Done.\n```json\n{"handoff":"h","status":"done"}\n```\n'), { handoff: 'h', status: 'done' });
  assert.deepEqual(parseAnswer('```json\n{"a":1}\n```\nlater\n```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(parseAnswer('I think {this} and then {"verdict":"PASS","review":"a {b} c"}'), { verdict: 'PASS', review: 'a {b} c' });
  assert.equal(parseAnswer('no json here'), null);
  assert.equal(parseAnswer('[1,2]'), null);
  assert.equal(parseAnswer(undefined), null);
  assert.deepEqual(caretakerResult({ text: 'x {"plan":"p"}', toolCalls: 3 }), { structured_output: { plan: 'p' }, result: 'x {"plan":"p"}' });
  assert.equal(cycleOutcome('developer', caretakerResult({ text: 'nothing' }).structured_output, 1, true, 'nothing').status, 'blocked');
});

test('the agents of a Caretaker agents.json', () => {
  assert.deepEqual(caretakerAgents([{ name: 'A', model: 'm', systemPrompt: 'secret' }, { name: ' ' }, null, { name: 'B' }]), [{ name: 'A', model: 'm' }, { name: 'B', model: '' }]);
  assert.deepEqual(caretakerAgents({}), []);
});

test('planner outcomes', () => {
  assert.deepEqual(cycleOutcome('planner', { plan: ' P ' }, 1, true), { type: 'plan', content: 'P', status: 'active' });
  assert.equal(cycleOutcome('planner', { blockedReason: 'why' }, 1, true).status, 'blocked');
  const none = cycleOutcome('planner', null, 1, true, 'tail');
  assert.equal(none.status, 'blocked');
  assert.match(none.content, /without a plan\. Last output: tail/);
});

test('developer outcomes', () => {
  assert.equal(cycleOutcome('developer', { handoff: 'h', status: 'active' }, 1, true).status, 'active');
  assert.equal(cycleOutcome('developer', { handoff: 'h', status: 'done' }, 1, true).status, 'reviewing');
  assert.equal(cycleOutcome('developer', { handoff: 'h', status: 'done' }, 1, false).status, 'done');
  assert.equal(cycleOutcome('developer', { handoff: 'h', status: 'blocked' }, 1, true).blockedReason, 'Blocked by the agent without a reason.');
  const none = cycleOutcome('developer', { status: 'done' }, 1, true);
  assert.deepEqual([none.type, none.status], ['system', 'blocked']);
});

test('reviewer outcomes: only an explicit PASS finishes, the third request blocks', () => {
  assert.equal(cycleOutcome('reviewer', { verdict: 'PASS', review: 'ok' }, 1, true).status, 'done');
  assert.equal(cycleOutcome('reviewer', { verdict: 'CHANGES_REQUESTED', review: 'x' }, 1, true).status, 'active');
  assert.equal(cycleOutcome('reviewer', { verdict: 'pass' }, 2, true).status, 'active');
  assert.equal(cycleOutcome('reviewer', {}, MAX_REVIEW_ROUNDS, true).status, 'blocked');
  assert.equal(cycleOutcome('reviewer', {}, MAX_REVIEW_ROUNDS + 1, true).status, 'blocked');
  assert.equal(cycleOutcome('reviewer', { verdict: 'PASS' }, MAX_REVIEW_ROUNDS + 1, true).status, 'done');
});

const cyc = (over) => ({ taskId: 'web-1', role: 'developer', chain: 0, startStatus: 'active', round: 1, reviewOn: true, result: null, model: 'm', why: '', ...over });
const task = { id: 'web-1', status: 'active', checklist: [{ id: 'c1', text: 'a', status: 'pending' }, { id: 'c2', text: 'b', status: 'pending' }] };
const result = (structured_output, more) => ({ structured_output, ...more });

test('cycle end: a developer handoff is saved, the checklist patched, the Run goes on', () => {
  const end = cycleEnd(cyc({ result: result({ handoff: 'did it', status: 'active', checklist: [{ id: 'c2', status: 'done' }, { id: 'c1', status: 'bogus' }, { id: 'zz', status: 'done' }] }) }), task, '', 'NOW', '00:05');
  assert.deepEqual(end.message, { taskId: 'web-1', type: 'handoff', role: 'assistant', agentLabel: 'developer · m', content: 'did it', createdAt: 'NOW' });
  assert.deepEqual(end.patch, { cycleStartedAt: '', updatedAt: 'NOW', checklist: [{ id: 'c1', text: 'a', status: 'pending' }, { id: 'c2', text: 'b', status: 'done' }] });
  assert.equal(end.goOn, true);
  assert.equal(end.broken, false);
});

test('a plan writes the checklist: known ids keep their status, the rest is new', () => {
  const now = [{ id: 'c1', text: 'a', status: 'done' }, { id: 'c2', text: 'b', status: 'pending' }];
  assert.deepEqual(plannedChecklist(now, [{ text: ' first ' }, { id: 'c1', text: 'a, reworded' }, { id: 'zz', text: 'new' }, { id: 'c1', text: 'twice' }, { text: ' ' }]), [
    { id: 'c3', text: 'first', status: 'pending' },
    { id: 'c1', text: 'a, reworded', status: 'done' },
    { id: 'c4', text: 'new', status: 'pending' },
    { id: 'c5', text: 'twice', status: 'pending' },
  ]);
  assert.equal(plannedChecklist(now, []), null);
  assert.equal(plannedChecklist(now, undefined), null);
  assert.deepEqual(plannedChecklist(undefined, [{ text: 'x' }]), [{ id: 'c1', text: 'x', status: 'pending' }]);
  const t = { id: 'web-1', status: 'planning', checklist: now };
  const plan = (out) => cycleEnd({ role: 'planner', startStatus: 'planning', round: 1, reviewOn: true, result: { structured_output: out, result: '' } }, t, '', 'NOW', '');
  assert.deepEqual(plan({ plan: 'p', checklist: [{ text: 'only' }] }).patch.checklist, [{ id: 'c3', text: 'only', status: 'pending' }]);
  assert.equal(plan({ plan: 'p' }).patch.checklist, undefined);
  // A planner that blocks changes nothing.
  assert.equal(plan({ plan: '', blockedReason: 'why', checklist: [{ text: 'only' }] }).patch.checklist, undefined);
});

test('cycle end: done goes to reviewing and on to the reviewer; a pass ends the Run', () => {
  const dev = cycleEnd(cyc({ result: result({ handoff: 'h', status: 'done' }) }), task, '', 'NOW', '');
  assert.equal(dev.patch.status, 'reviewing');
  assert.equal(dev.goOn, true);
  const rev = cycleEnd(cyc({ role: 'reviewer', startStatus: 'reviewing', result: result({ verdict: 'PASS', review: 'ok' }) }), { ...task, status: 'reviewing' }, '', 'NOW', '');
  assert.equal(rev.patch.status, 'done');
  assert.equal(rev.goOn, false);
});

test('cycle end: a status the owner changed meanwhile is left alone', () => {
  const end = cycleEnd(cyc({ result: result({ handoff: 'h', status: 'done' }) }), { ...task, status: 'paused' }, '', 'NOW', '');
  assert.equal('status' in end.patch, false);
  assert.equal(end.goOn, false);
  assert.equal(end.message.type, 'handoff');
});

test('cycle end: a long failure keeps its start and its end as the reason', () => {
  const end = cycleEnd({ role: 'developer', startStatus: 'active', round: 1, reviewOn: true, result: null }, { id: 'web-1', status: 'active' }, `Bootstrap command failed: \`x\` (exit 1)\n${'noise '.repeat(200)}sh: 1: pnpm: not found`, 'NOW', '');
  assert.match(end.patch.blockedReason, /^The developer's cycle failed: Bootstrap command failed: `x` \(exit 1\)/);
  assert.match(end.patch.blockedReason, /pnpm: not found$/);
  assert.ok(end.patch.blockedReason.length < 500);
});

test('cycle end: failure and timeout block the task', () => {
  const failed = cycleEnd(cyc(), task, 'claude exited with code 1.', 'NOW', '00:01');
  assert.equal(failed.patch.status, 'blocked');
  assert.match(failed.patch.blockedReason, /cycle failed: claude exited/);
  assert.deepEqual([failed.message.type, failed.message.role, failed.broken, failed.failed, failed.goOn], ['system', 'system', true, true, false]);
  const late = cycleEnd(cyc({ why: 'timeout' }), task, '', 'NOW', '15:00');
  assert.equal(late.patch.status, 'blocked');
  assert.match(late.message.content, /ran past its time budget \(15:00\)/);
});

test('cycle end: stopped by hand with a clean exit leaves the status alone', () => {
  const end = cycleEnd(cyc({ why: 'stopped' }), task, '', 'NOW', '00:09');
  assert.equal('status' in end.patch, false);
  assert.match(end.message.content, /stopped by the owner after 00:09/);
  assert.equal(end.goOn, false);
});

// The process killed by Stop, Pause or the time budget exits non-zero: not a failure.
test('cycle end: the exit error of a process the app killed is ignored', () => {
  const stopped = cycleEnd(cyc({ why: 'stopped' }), task, 'claude exited with code 143.', 'NOW', '00:09');
  assert.equal('status' in stopped.patch, false);
  assert.match(stopped.message.content, /stopped by the owner/);
  assert.deepEqual([stopped.broken, stopped.failed], [true, false]);
  const late = cycleEnd(cyc({ why: 'timeout' }), task, 'claude exited with code 143.', 'NOW', '15:00');
  assert.equal(late.patch.status, 'blocked');
  assert.match(late.patch.blockedReason, /ran past the time budget/);
  assert.equal(late.failed, false);
});

test('cycle end: the chain cap blocks instead of going on', () => {
  const end = cycleEnd(cyc({ chain: MAX_CHAIN - 1, result: result({ handoff: 'h', status: 'active' }) }), task, '', 'NOW', '');
  assert.equal(end.patch.status, 'blocked');
  assert.equal(end.after.status, 'blocked');
  assert.equal(end.goOn, false);
});

test('cycle end: denied tool calls are noted for the developer; a missing task writes no status', () => {
  const end = cycleEnd(cyc({ result: result({ handoff: 'h', status: 'active' }, { permission_denials: [1, 2] }) }), undefined, '', 'NOW', '');
  assert.match(end.message.content, /_2 tool calls were denied/);
  assert.deepEqual(end.patch, { cycleStartedAt: '', updatedAt: 'NOW' });
  assert.equal(end.after, null);
  assert.equal(end.goOn, false);
});

test('the queue takes the runnable task untouched for longest', () => {
  const projects = new Map([['web', { dir: '/w' }], ['nodir', {}]]);
  const tasks = [
    { id: 'web-1', projectId: 'web', status: 'active', updatedAt: '2026-01-03' },
    { id: 'web-2', projectId: 'web', status: 'reviewing', updatedAt: '2026-01-02' },
    { id: 'web-3', projectId: 'web', status: 'planning', updatedAt: '2026-01-01', archived: true },
    { id: 'web-4', projectId: 'web', status: 'paused', updatedAt: '2026-01-01' },
    { id: 'nodir-1', projectId: 'nodir', status: 'active', updatedAt: '2026-01-01' },
    { id: 'web-5', projectId: 'web', status: 'active', updatedAt: '2026-01-01' },
  ];
  const pick = (pending = new Map(), held = new Set()) => (nextTask(tasks, projects, pending, held) || {}).id;
  assert.equal(pick(), 'web-5');
  assert.equal(pick(new Map(), new Set(['web-5'])), 'web-2');
  // A patch not yet in the snapshot counts: web-5 was just blocked, web-2 just moved.
  assert.equal(pick(new Map([['web-5', { status: 'blocked' }], ['web-2', { updatedAt: '2026-01-09' }]])), 'web-1');
  assert.equal(nextTask([], projects, new Map(), new Set()), undefined);
});

test('a Claude Code cycle is a session when the app gives it an id', () => {
  const id = '0b0e7c1e-3f5a-4a59-9d55-2f6c1d2e3f40';
  assert.match(cycleCommand('developer', {}, null, id), new RegExp(`--session-id ${id} `));
  assert.doesNotMatch(cycleCommand('developer', {}, null, id), /--no-session-persistence/);
  assert.match(cycleCommand('developer', {}, null, "x'; rm -rf ~"), /--no-session-persistence/);
  assert.match(cycleCommand('developer', {}, null), /--no-session-persistence/);
  assert.doesNotMatch(cycleCommand('developer', {}, { runner: 'caretaker', caretakerAgent: 'A' }, id), /session/);
  assert.equal(transcriptPath(id), `~/.claude/caretaker-tasks/cycles/${id}.jsonl`);
});

test('what is kept of a cycle and how it is shown', () => {
  const assistant = (content) => ({ type: 'assistant', message: { content } });
  assert.equal(slimEvent({ type: 'system', subtype: 'init' }), null);
  assert.equal(slimEvent(assistant([{ type: 'thinking', thinking: '' }])), null);
  // The answer itself is the thread's note, not part of the transcript.
  assert.equal(slimEvent(assistant([{ type: 'tool_use', id: 't9', name: 'StructuredOutput', input: { plan: 'p' } }])), null);
  const call = slimEvent(assistant([{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a/b.txt' } }]));
  assert.deepEqual(call.blocks.map((b) => b.t), ['text', 'tool']);
  const result = slimEvent({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'x'.repeat(MAX_RESULT + 50) }] }] } });
  assert.match(result.results[0].text, /\[… 50 more characters\]$/);
  assert.equal(slimEvent({ type: 'user', message: { content: 'a synthetic nudge' } }), null);
  assert.deepEqual(slimEvent({ type: 'result', is_error: true, result: 'boom' }), { type: 'notice', text: 'boom' });
  assert.equal(slimEvent({ type: 'result', is_error: false, result: 'fine' }), null);
  assert.deepEqual(slimEvent({ text: 'final', toolCalls: 2 }, true), { type: 'assistant', blocks: [{ t: 'text', text: 'final' }] });
  assert.equal(slimEvent({ noise: 1 }, true), null);

  const pending = slimEvent(assistant([{ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'a  b' } }]));
  const lines = [{ type: 'prompt', text: 'Do it.' }, call, result, pending, { type: 'results', results: [{ id: 'gone', text: 'orphan' }] }].map((e) => JSON.stringify(e)).join('\n');
  const items = transcriptItems(parseTranscript(`${lines}\nnot json\n`));
  assert.deepEqual(items.map((i) => i.kind), ['prompt', 'text', 'tool', 'tool']);
  assert.equal(items[2].done, true);
  assert.equal(items[3].done, false);
  assert.equal(toolSummary(items[2]), 'Read /a/b.txt');
  assert.equal(toolSummary(items[3]), 'Grep a b');
  assert.equal(toolSummary({ name: 'Odd', input: 'not json' }), 'Odd');
  assert.deepEqual(transcriptItems(null), []);
});

test('the summary of a tool call keeps the first 120 characters of a long argument', () => {
  const command = 'x'.repeat(300);
  assert.equal(toolSummary({ name: 'Bash', input: JSON.stringify({ command }) }), `Bash ${'x'.repeat(120)}`);
});

test('the card of a cycle ends with how the cycle ended', () => {
  const base = { taskId: 't-1', agentName: 'Dev', chain: 0, round: 1, reviewOn: true, model: 'm', why: '', tools: 3 };
  const task = (status) => ({ id: 't-1', status, checklist: [] });
  const end = (done, status, error = '') => cycleEnd({ ...base, startStatus: status, ...done }, task(status), error, '2026-01-01T00:00:00.000Z', '00:10').card;
  assert.deepEqual(end({ role: 'planner', result: { structured_output: { plan: 'p' } } }, 'planning'), { cycleOutcome: 'plan', agentLabel: 'Dev · m', endedAt: '2026-01-01T00:00:00.000Z', ran: '00:10', tools: 3 });
  assert.equal(end({ role: 'planner', result: { structured_output: {} } }, 'planning').cycleOutcome, 'blocked');
  assert.equal(end({ role: 'developer', result: { structured_output: { handoff: 'h', status: 'active' } } }, 'active').cycleOutcome, 'handoff');
  assert.equal(end({ role: 'developer', result: { structured_output: { handoff: 'h', status: 'done' } } }, 'active').cycleOutcome, 'completed');
  assert.equal(end({ role: 'developer', result: { structured_output: { handoff: 'h', status: 'blocked' } } }, 'active').cycleOutcome, 'blocked');
  assert.equal(end({ role: 'reviewer', result: { structured_output: { verdict: 'PASS', review: 'ok' } } }, 'reviewing').cycleOutcome, 'review-pass');
  assert.equal(end({ role: 'reviewer', result: { structured_output: { verdict: 'NO', review: 'x' } } }, 'reviewing').cycleOutcome, 'review-changes');
  assert.equal(end({ role: 'developer', why: 'stopped' }, 'active', 'exit 143').cycleOutcome, 'aborted');
  assert.equal(end({ role: 'developer' }, 'active', 'claude exited with code 1').cycleOutcome, 'failed');
});

test('every cycle outcome has a label', () => {
  for (const outcome of ['running', 'plan', 'handoff', 'completed', 'blocked', 'review-pass', 'review-changes', 'aborted', 'failed']) {
    assert.equal(typeof OUTCOME_LABELS[outcome], 'string', outcome);
    assert.notEqual(OUTCOME_LABELS[outcome].trim(), '', outcome);
  }
});

test('a task has a branch and a worktree of its own', () => {
  assert.equal(taskBranch({ id: 'web-3', title: 'Fix the  Login: page!' }), 'caretaker/task-web-3-fix-the-login-page');
  assert.equal(taskBranch({ id: 'web-3', title: '' }), 'caretaker/task-web-3-task');
  // The branch a task already has survives a change of title.
  assert.equal(taskBranch({ id: 'web-3', title: 'New title', branch: 'caretaker/task-web-3-old' }), 'caretaker/task-web-3-old');
  assert.equal(worktreePath('/home/me/', 'web-3'), '/home/me/.caretaker-tasks/worktrees/web-3');
  assert.equal(worktreePath('C:\\Users\\me\\', 'web-3'), 'C:\\Users\\me/.caretaker-tasks/worktrees/web-3');
  assert.equal(workDir('/w/web-3', ''), '/w/web-3');
  assert.equal(workDir('/w/web-3', 'packages/app/'), '/w/web-3/packages/app');
  assert.equal(workDir('/w/web-3', '/packages/app'), '/w/web-3/packages/app');
  assert.equal(workDir('/w/web-3', '/'), '/w/web-3');
  assert.equal(commitMessage({ id: 'web-3', title: ' Fix\nthe page ' }), 'chore(auto): Fix the page');
  assert.equal(commitMessage({ id: 'web-3' }), 'chore(auto): web-3');
  assert.equal(commitMessage({ id: 'web-3', title: '   ' }), 'chore(auto): web-3');
});

test('project commands: one per line, and what their failures say', () => {
  assert.deepEqual(commandList(' pnpm install \n\n  pnpm build && pnpm db:seed\n'), ['pnpm install', 'pnpm build && pnpm db:seed']);
  assert.deepEqual(commandList(['a ', '', null, 'b']), ['a', 'b']);
  assert.deepEqual(commandList(undefined), []);
  assert.equal(bootstrapError({ command: 'pnpm install', code: 1, output: ' no lockfile \n' }), 'Bootstrap command failed: `pnpm install` (exit 1)\nno lockfile');
  assert.match(bootstrapError({ command: 'sleep 999', code: null, output: '' }), /\(timed out\)/);
  const note = teardownNote([{ command: 'dropdb x', code: 2, output: 'no such db' }], 3);
  assert.match(note, /^Teardown: 1 of 3 command\(s\) failed\. The worktree is removed anyway\./);
  assert.match(note, /`dropdb x` \(exit 2\)\n```\nno such db\n```/);
});

test('the git step after a cycle: the push gates done, a failed commit blocks', () => {
  const end = (status, goOn) => ({ patch: { status }, after: { id: 't-1', status }, goOn, broken: false, failed: false });
  const clean = gitEnd(end('reviewing', true), { commitError: '', pushError: '' });
  assert.deepEqual([clean.patch.status, clean.goOn, clean.finalize, clean.notes.length], ['reviewing', true, false, 0]);
  // Done, committed and pushed: the worktree can go.
  assert.equal(gitEnd(end('done', false), { commitError: '', pushError: '' }).finalize, true);
  // A push that fails on the way is a note; the task goes on.
  const late = gitEnd(end('reviewing', true), { commitError: '', pushError: 'no route' });
  assert.deepEqual([late.patch.status, late.goOn, late.finalize], ['reviewing', true, false]);
  assert.match(late.notes[0], /could not be pushed .*no route/);
  // A push that fails at the gate blocks the task and keeps the worktree.
  const gate = gitEnd(end('done', false), { commitError: '', pushError: 'rejected' });
  assert.deepEqual([gate.patch.status, gate.after.status, gate.finalize, gate.broken], ['blocked', 'blocked', false, true]);
  assert.match(gate.patch.blockedReason, /not done: rejected/);
  // Work that is not on the branch never goes on, and never loses its worktree.
  const lost = gitEnd(end('done', true), { commitError: 'index.lock', pushError: '' });
  assert.deepEqual([lost.patch.status, lost.goOn, lost.finalize], ['blocked', false, false]);
  // A task with no document left has nothing to finalize.
  assert.equal(gitEnd({ patch: {}, after: null, goOn: false, broken: true }, { commitError: '', pushError: '' }).finalize, false);
});

test('the briefs of a task in a worktree', () => {
  const task = { id: 't-1', title: 'T', checklist: [], branch: 'caretaker/task-t-1-t', worktreePath: '/w/t-1', baseRef: 'abc123' };
  assert.match(cyclePrompt('developer', task, [], 1, null, {}), /on the task's own branch, `caretaker\/task-t-1-t`\. The app commits your work after the cycle: do not commit/);
  assert.match(cyclePrompt('reviewer', task, [], 1, null, {}), /git diff abc123\.\.HEAD/);
  assert.doesNotMatch(cyclePrompt('developer', { id: 't-1', title: 'T' }, [], 1, null, {}), /worktree/);
  assert.doesNotMatch(cyclePrompt('reviewer', { id: 't-1', title: 'T', branch: 'b' }, [], 1, null, {}), /git diff \S+\.\.HEAD/);
  assert.doesNotMatch(cyclePrompt('planner', task, [], 1, null, {}), /do not commit/);
});

test("a task's container: its name, its mounts, and who may run in it", () => {
  assert.equal(dockerImage({ dockerImage: ' node:22-slim ' }), 'node:22-slim');
  assert.equal(dockerImage({ dockerImage: 'node' }), 'node');
  assert.equal(dockerImage({ dockerImage: 'ghcr.io/me/img@sha256:abc' }), 'ghcr.io/me/img@sha256:abc');
  for (const bad of ['', '--privileged', 'a b', './Docker\nfile', 'x;y']) assert.equal(dockerImage({ dockerImage: bad }), '');
  assert.equal(containerName('web-3'), 'caretaker-tasks-web-3');
  assert.equal(containerName('a b;c'), 'caretaker-tasks-a-b-c');
  assert.equal(containerPath('/w/web-3'), '/w/web-3');
  assert.equal(containerPath('C:\\Users\\me\\wt\\'), '/c/Users/me/wt');
  assert.deepEqual(dockerRunArgs({ name: 'n', image: 'img', worktree: '/w/web-3', gitDir: '/repo/.git', dir: '/w/web-3/app', user: '1000:1000' }),
    ['run', '-d', '--entrypoint', 'sleep', '--user', '1000:1000', '-v', '/w/web-3:/w/web-3', '-v', '/repo/.git:/repo/.git', '-w', '/w/web-3/app', '--name', 'n', 'img', 'infinity']);
  assert.deepEqual(dockerRunArgs({ name: 'n', image: 'img', worktree: 'C:/w/web-3', gitDir: null, dir: 'C:/w/web-3', user: '' }),
    ['run', '-d', '--entrypoint', 'sleep', '-v', 'C:/w/web-3:/c/w/web-3', '-w', '/c/w/web-3', '--name', 'n', 'img', 'infinity']);
  assert.deepEqual(dockerExecArgs('n', '/w/web-3', 'pnpm install && pnpm test'), ['exec', '-w', '/w/web-3', 'n', 'sh', '-lc', 'pnpm install && pnpm test']);
  const ct = { runner: 'caretaker', caretakerAgent: 'A' };
  const docker = { dockerImage: 'img' };
  assert.equal(dockerBlock('developer', ct, docker), '');
  assert.equal(dockerBlock('developer', null, {}), '');
  assert.equal(dockerBlock('developer', null, docker), '');
  assert.equal(dockerBlock('planner', null, docker), '');
  assert.equal(dockerBlock('reviewer', null, docker), '');
  assert.match(dockerBlock('planner', ct, { dockerImage: '--rm' }), /neither an image name nor the path of a Dockerfile/);
  // The agent's shell goes into the container; a planner has none.
  const box = { name: 'n', dir: '/w/web-3/app', hook: '/home/me/.claude/caretaker-tasks/docker-hook.mjs' };
  assert.deepEqual(cycleArgv('developer', docker, ct, '', box).args.slice(-3), ['--unattended', '--docker-container', 'n']);
  assert.deepEqual(cycleArgv('reviewer', docker, ct, '', box).args.slice(-2), ['--docker-container', 'n']);
  assert.deepEqual(cycleArgv('planner', docker, ct, '', box).args.slice(-1), ['--read-only']);
  // A Claude Code developer: the hook, and its file tools held to the directory, whatever the project's mode.
  const cc = cycleArgv('developer', { ...docker, permissionMode: 'bypassPermissions' }, null, '', box).args;
  assert.deepEqual(cc.slice(cc.indexOf('--permission-mode'), cc.indexOf('--settings')), ['--permission-mode', 'dontAsk', '--allowedTools', 'Bash', 'Glob', 'Grep', 'Read(//w/web-3/app/**)', 'Edit(//w/web-3/app/**)', 'Write(//w/web-3/app/**)', 'MultiEdit(//w/web-3/app/**)']);
  assert.deepEqual(JSON.parse(cc[cc.indexOf('--settings') + 1]), dockerHookSettings(box.hook, 'n', box.dir));
  assert.equal(dockerHookSettings('C:/Users/me/h.mjs', 'n', 'C:\\w\\my app').hooks.PreToolUse[0].hooks[0].command, 'node "C:/Users/me/h.mjs" n "/c/w/my app" || exit 2');
  assert.ok(dockerAllowlist('C:\\w\\app').includes('Edit(//c/w/app/**)'));
  assert.equal(dockerAllowlist('/w/app')[0], 'Bash');
  // Reviewer and planner on Claude Code have no shell to send anywhere.
  assert.doesNotMatch(cycleCommand('reviewer', docker, null, '', box), /settings/);
  assert.doesNotMatch(cycleCommand('developer', docker, null, ''), /settings/);
  // What the cycles are told.
  const inBox = { id: 't-1', worktreePath: '/w/t-1', branch: 'b' };
  assert.match(cyclePrompt('developer', inBox, [], 1, null, docker), /inside a Docker container made from the image `img`/);
  assert.doesNotMatch(cyclePrompt('developer', inBox, [], 1, null, docker), /shell commands are refused/);
  assert.match(cyclePrompt('planner', inBox, [], 1, null, docker), /`git` may not be installed there/);
  assert.doesNotMatch(cyclePrompt('developer', { id: 't-1' }, [], 1, null, docker), /Docker/);
  assert.doesNotMatch(cyclePrompt('reviewer', inBox, [], 1, null, docker), /Docker/);
});

test('several cycles: one per task and per directory, up to the limit', () => {
  assert.equal(maxCycles({}), 2);
  assert.equal(maxCycles(null), 2);
  assert.equal(maxCycles({ maxCycles: 1 }), 1);
  assert.equal(maxCycles({ maxCycles: 99 }), 6);
  assert.equal(maxCycles({ maxCycles: 0 }), 2);
  assert.equal(maxCycles({ maxCycles: 1.5 }), 2);
  const git = { dir: '/repo' };
  const plain = { dir: '/plain' };
  assert.equal(holdDir({ id: 'a-1' }, git), '/repo');
  assert.equal(holdDir({ id: 'a-1', worktreePath: '/wt/a-1' }, git), '/wt/a-1');
  assert.equal(runBlock({ id: 'a-1' }, git, busyNow([], 2)), '');
  // The same task never runs twice.
  assert.match(runBlock({ id: 'a-1' }, git, busyNow([{ taskId: 'a-1', dir: '/wt/a-1' }], 2)), /already running on this task/);
  // The limit.
  assert.match(runBlock({ id: 'a-3' }, git, busyNow([{ taskId: 'a-1', dir: '/wt/a-1' }, { taskId: 'b-1', dir: '/plain' }], 2)), /2 cycles are running/);
  assert.match(runBlock({ id: 'a-3' }, git, busyNow([{ taskId: 'a-1', dir: '/wt/a-1' }], 1)), /1 cycle is running/);
  // A sibling that is making its worktree holds the project's directory; one that has it does not.
  assert.match(runBlock({ id: 'a-2' }, git, busyNow([{ taskId: 'a-1', dir: '/repo' }], 3)), /working in this project's directory/);
  assert.equal(runBlock({ id: 'a-2' }, git, busyNow([{ taskId: 'a-1', dir: '/wt/a-1' }], 3)), '');
  // A task that has its worktree does not wait for a sibling's first cycle.
  assert.equal(runBlock({ id: 'a-2', worktreePath: '/wt/a-2' }, git, busyNow([{ taskId: 'a-1', dir: '/repo' }], 3)), '');
  // Outside git a project runs one cycle at a time.
  assert.match(runBlock({ id: 'p-2' }, plain, busyNow([{ taskId: 'p-1', dir: '/plain' }], 3)), /working in this project's directory/);
});

test('the queue skips what cannot start now', () => {
  const projects = new Map([['a', { dir: '/repo' }], ['p', { dir: '/plain' }]]);
  const tasks = [
    { id: 'p-1', projectId: 'p', status: 'active', updatedAt: '1' },
    { id: 'p-2', projectId: 'p', status: 'active', updatedAt: '2' },
    { id: 'a-1', projectId: 'a', status: 'active', updatedAt: '3', worktreePath: '/wt/a-1' },
    { id: 'a-2', projectId: 'a', status: 'planning', updatedAt: '4' },
  ];
  const pick = (cycles, max) => (nextTask(tasks, projects, new Map(), new Set(), busyNow(cycles, max)) || {}).id;
  assert.equal(pick([], 3), 'p-1');
  assert.equal(pick([{ taskId: 'p-1', dir: '/plain' }], 3), 'a-1'); // p-2 waits for its directory
  assert.equal(pick([{ taskId: 'p-1', dir: '/plain' }, { taskId: 'a-1', dir: '/wt/a-1' }], 3), 'a-2');
  assert.equal(pick([{ taskId: 'p-1', dir: '/plain' }, { taskId: 'a-1', dir: '/wt/a-1' }], 2), undefined); // full
  assert.equal(pick([{ taskId: 'p-1', dir: '/plain' }, { taskId: 'a-1', dir: '/wt/a-1' }, { taskId: 'a-2', dir: '/repo' }], 6), undefined);
});

test('the clock never folds minutes into hours', () => {
  assert.equal(clock(3600000), '60:00');
  assert.equal(clock(6005000), '100:05'); // 100 minutes and 5 seconds
});

test('how each system starts a program', () => {
  // Linux and macOS: a login shell for the PATH, the arguments handed over untouched.
  assert.deepEqual(startPlan('linux', 'git', ['commit', '-m', "it's; rm -rf ~"]), { command: 'bash', args: ['-lc', 'exec "$0" "$@"', 'git', 'commit', '-m', "it's; rm -rf ~"], options: {} });
  assert.equal(startPlan('darwin', 'claude', ['-p']).command, 'bash');
  // Windows: an .exe directly, with the arguments as they are.
  assert.deepEqual(startPlan('win32', 'git', ['status'], 'C:\\Program Files\\Git\\cmd\\git.exe'), { command: 'C:\\Program Files\\Git\\cmd\\git.exe', args: ['status'], options: {} });
  assert.deepEqual(startPlan('win32', 'git', ['status']), { command: 'git', args: ['status'], options: {} });
  // Windows: a script through cmd.exe, its path quoted, every argument escaped.
  const shim = startPlan('win32', 'claude', ['-p', 'a b', '{"x":1}', 'two\nlines & more'], 'C:\\npm\\claude.cmd');
  assert.equal(shim.options.shell, true);
  assert.equal(shim.command, '"C:\\npm\\claude.cmd"');
  assert.equal(startPlan('win32', 'claude', [], 'C:\\Program Files (x86)\\npm\\claude.cmd').command, '"C:\\Program Files (x86)\\npm\\claude.cmd"');
  assert.deepEqual(shim.args, ['^^^"-p^^^"', '^^^"a^^^ b^^^"', '^^^"{\\^^^"x\\^^^":1}^^^"', '^^^"two^^^ lines^^^ ^^^&^^^ more^^^"']);
  assert.equal(winArg('end\\'), '^^^"end\\\\^^^"');
  assert.equal(pickProgram('C:\\npm\\claude\r\nC:\\npm\\claude.cmd\r\n'), 'C:\\npm\\claude.cmd');
  assert.equal(pickProgram('C:\\npm\\claude.cmd\r\nC:\\bin\\claude.exe\r\n'), 'C:\\bin\\claude.exe');
  assert.equal(pickProgram('INFO: Could not find files for the given pattern(s).'), '');
});

test('a Dockerfile as the image: built into an image of the project, from the Dockerfile\'s own folder', async () => {
  const { dockerfilePlan, dockerBuildArgs, isDockerfile, dockerImage: img, cyclePrompt: prompt } = await import('../skills/board-setup/board/rules.js');
  assert.deepEqual(['./Dockerfile', '/abs/Dockerfile', '.\\docker\\Dockerfile', 'node:22', '', '-f'].map(isDockerfile), [true, true, true, false, false, false]);
  assert.equal(img({ dockerImage: ' ./docker/Dockerfile.dev ' }), './docker/Dockerfile.dev');
  assert.equal(dockerfilePlan('web', { dir: '/w', dockerImage: 'node:22' }), null);
  const rel = dockerfilePlan('Web Shop', { dir: '/home/me/my shop/', dockerImage: './docker/Dockerfile.dev' });
  assert.deepEqual(rel, { file: '/home/me/my shop/docker/Dockerfile.dev', context: '/home/me/my shop/docker', tag: 'caretaker-tasks-project-web-shop:latest' });
  assert.deepEqual(dockerBuildArgs(rel), ['build', '-f', '/home/me/my shop/docker/Dockerfile.dev', '-t', 'caretaker-tasks-project-web-shop:latest', '/home/me/my shop/docker']);
  assert.deepEqual(dockerfilePlan('web', { dir: '/w', dockerImage: './Dockerfile' }), { file: '/w/Dockerfile', context: '/w', tag: 'caretaker-tasks-project-web:latest' });
  assert.deepEqual(dockerfilePlan('web', { dir: '/w', dockerImage: '/opt/images/Dockerfile' }), { file: '/opt/images/Dockerfile', context: '/opt/images', tag: 'caretaker-tasks-project-web:latest' });
  assert.deepEqual(dockerfilePlan('web', { dir: 'C:\\src\\web', dockerImage: '.\\Dockerfile' }), { file: 'C:\\src\\web\\Dockerfile', context: 'C:\\src\\web', tag: 'caretaker-tasks-project-web:latest' });
  const told = prompt('developer', { id: 'web-1', title: 't', worktreePath: '/wt' }, [], 1, null, { dockerImage: './Dockerfile' });
  assert.match(told, /made from the Dockerfile `\.\/Dockerfile`/);
});

test('SDD: the planner may write Markdown and nothing else, whoever runs it', async () => {
  const { cyclePrompt: prompt } = await import('../skills/board-setup/board/rules.js');
  const sid = '11111111-2222-4333-8444-555555555555';
  const on = { sddEnabled: true };
  const allowed = (args) => args.slice(args.indexOf('--allowedTools') + 1, args.findIndex((a, i) => i > args.indexOf('--allowedTools') && a.startsWith('--')));
  const planner = cycleArgv('planner', on, null, sid).args;
  assert.deepEqual(allowed(planner).slice(-3), ['Write(**/*.md)', 'Edit(**/*.md)', 'MultiEdit(**/*.md)']);
  assert.ok(!allowed(planner).includes('Bash'));
  assert.equal(planner[planner.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.ok(!cycleArgv('planner', {}, null, sid).args.includes('Write(**/*.md)'));
  assert.ok(!cycleArgv('planner', { sddEnabled: 'yes' }, null, sid).args.includes('Write(**/*.md)'));
  assert.ok(!cycleArgv('reviewer', on, null, sid).args.includes('Write(**/*.md)'));
  const ct = { runner: 'caretaker', caretakerAgent: 'Dev' };
  assert.deepEqual(cycleArgv('planner', on, ct, sid).args.slice(-2), ['--read-only', '--sdd']);
  assert.ok(!cycleArgv('planner', {}, ct, sid).args.includes('--sdd'));
  assert.ok(!cycleArgv('developer', on, ct, sid).args.includes('--sdd'));
  assert.match(prompt('planner', { id: 'web-1', title: 't' }, [], 1, null, on), /write or edit Markdown files/);
  assert.match(prompt('planner', { id: 'web-1', title: 't' }, [], 1, null, {}), /you cannot change anything/);
});

test('the task form: a checklist as text keeps the items whose line is unchanged', async () => {
  const { checklistText, checklistFromText, nextSeq, cycleRunning } = await import('../skills/board-setup/board/rules.js');
  const old = [{ id: 'c1', text: 'Write it', status: 'done' }, { id: 'c2', text: 'Test it', status: 'in_progress' }, { id: 'keep', text: 'Ship it', status: 'pending' }];
  assert.equal(checklistText(old), 'Write it\nTest it\nShip it');
  assert.equal(checklistText(undefined), '');
  assert.deepEqual(checklistFromText('  - [x] Test it \n\nWrite it again\n* Write it\nShip it', old), [
    { id: 'c2', text: 'Test it', status: 'in_progress' },
    { id: 'c3', text: 'Write it again', status: 'pending' },
    { id: 'c1', text: 'Write it', status: 'done' },
    { id: 'keep', text: 'Ship it', status: 'pending' },
  ]);
  // Two equal lines take the item once; the second is new. Nothing written means no checklist.
  assert.deepEqual(checklistFromText('Write it\nWrite it', old).map((i) => [i.id, i.status]), [['c1', 'done'], ['c3', 'pending']]);
  assert.deepEqual(checklistFromText(' \n', old), []);
  assert.deepEqual(checklistFromText('a\nb', []), [{ id: 'c1', text: 'a', status: 'pending' }, { id: 'c2', text: 'b', status: 'pending' }]);
  assert.equal(nextSeq({ nextTaskSeq: 4 }, [{ seq: 2 }]), 4);
  assert.equal(nextSeq({ nextTaskSeq: 4 }, [{ seq: 7 }]), 8);
  assert.equal(nextSeq({}, []), 1);
  assert.deepEqual([cycleRunning({}, false), cycleRunning({ cycleStartedAt: 'T' }, false), cycleRunning({}, true)], [false, true, true]);
});

test('the board starts nothing for a project worked on by a Claude Project', () => {
  const claude = { dir: '/repo', executor: CLAUDE_PROJECT };
  const own = { dir: '/plain' };
  assert.equal(isClaudeProject(claude), true);
  assert.equal(isClaudeProject({ dir: '/repo', executor: '' }), false);
  assert.equal(isClaudeProject(undefined), false);
  // Run is refused whatever is free, and the queue (and so Auto-run and the chain) never takes it.
  assert.match(runBlock({ id: 'c-1' }, claude, busyNow([], 3)), /Claude Project/);
  const projects = new Map([['c', claude], ['p', own]]);
  const tasks = [
    { id: 'c-1', projectId: 'c', status: 'active', updatedAt: '2026-01-01' },
    { id: 'c-2', projectId: 'c', status: 'planning', updatedAt: '2026-01-02' },
    { id: 'p-1', projectId: 'p', status: 'active', updatedAt: '2026-01-03' },
  ];
  assert.equal((nextTask(tasks, projects, new Map(), new Set()) || {}).id, 'p-1');
  assert.equal(nextTask(tasks.slice(0, 2), projects, new Map(), new Set()), undefined);
});

test("a Claude Project's brief is the role's cycle prompt, without this computer's setup", () => {
  const project = { dir: '/repo', executor: CLAUDE_PROJECT, dockerImage: 'node:22', permissionMode: '' };
  const task = { id: 'c-1', projectId: 'c', title: 'Fix it', objective: 'It works', status: 'reviewing', branch: 'caretaker/task-c-1-fix-it', baseRef: 'abc', worktreePath: '/wt', checklist: [{ id: 'c1', text: 'Step', status: 'done' }] };
  const messages = [{ type: 'review', role: 'agent', content: 'Fix the test', createdAt: '2026-01-01' }];
  const brief = projectBrief(task, messages, project);
  assert.match(brief, /^Brief for task c-1 of the board's project c, for the reviewer\./);
  assert.match(brief, /review round 2 of 3/);
  assert.match(brief, /\[c1\] \(done\) Step/);
  assert.match(brief, /Fix the test/);
  // Nothing of this computer's worktree, container or permission mode.
  assert.doesNotMatch(brief, /node:22|\/wt|abc\.\.HEAD|shell commands are refused/);
  assert.match(projectBrief({ ...task, status: 'active' }, [], project), /for the developer\./);
});
