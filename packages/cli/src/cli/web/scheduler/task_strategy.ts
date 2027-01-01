import { codedNote } from '../../../lib/coded.js';
import { randomUUID } from 'node:crypto';
import * as harness from '../../../harness/index.js';
import { loadAgents, loadConfig } from '../../../store/json.js';
import { getDb, Task, Project, TaskMessage, getTaskById, saveTask, addTaskMessage, runQuery } from '../../../store/db.js';
import { runningTasks, runningTaskControllers, syncingProjects } from './locks.js';
import { isGitRepo, ensureWorktree, BranchDivergedError, agentDirIn, commitWip, runBootstrap, gitCommonDir, gitPrivateDirs, mainCheckout, syncProjectRepo, projectWorkingDir, pushBranch } from '../../../lib/task_git.js';
import { reachableAgentDir } from '../../../harness/agent_dir.js';
import { runDoneReview, lastFeedback, ownerNotes, ownerWords, MAX_REVIEW_ROUNDS, reviewTransition, reviewRoundLabel } from './task_review.js';
import { chatCycles, kickTasks, pickTask, runningCycles, sharedDirs } from './task_queue.js';
import { runBudget } from './run_budget.js';
import { taskSupervisor } from './task_supervisor.js';
import { finalizeTaskWorktree } from './task_teardown.js';
import { agentLabelOf, openCycle, filterHandoffMessages, resolveCycleOutcome, type CycleRecorder, type CycleRole } from './task_cycle.js';
import type { AgentConfig, ProviderConfig, ProjectConfig } from '../../../types.js';
import type { Tool } from '../../../harness/tools/types.js';
import type { RunCallbacks, RunOptions } from '../../../harness/index.js';
import { claudeCodeTaskExtras } from '../../../harness/claude_code_runner.js';
import { acpTaskExtras } from '../../../harness/acp_policy.js';
import { ModelLoop } from '../../../harness/repetition.js';
import { issueBridgeToken, revokeBridgeToken, getTaskBridgeUrl, subAgentExec } from '../mcp_bridge.js';
import {
  resolveRoleAgent,
  resolveReviewEnabled,
  resolveSddEnabled,
  resolveMaxRunSeconds,
  filterPlannerTools,
  plannerSubAgentLimits,
  resolveDockerImage,
  TaskRole,
} from './task_roles.js';
import { resolve as resolvePath, dirname } from 'node:path';
import { ensureContainer, containerName, dockerDevAllowlist, containerHasGit, isDockerfilePath, buildImage, containerRunning } from '../../../lib/docker.js';

function buildPrompt(
  systemPrompt: string,
  taskId: string,
  taskTitle: string,
  maxRunSeconds: number,
  maxTurns: number,
  workingDir?: string,
  agentDir?: string,
): string {
  const workspaceLine = workingDir
    ? `\n**Your workspace is: \`${workingDir}\`** — operate exclusively inside this directory. Do NOT reference or modify any other path on the filesystem${agentDir ? `, except your own folder \`${agentDir}\`` : ''}.\n`
    : '';

  return `${systemPrompt}
${workspaceLine}
---

You are running in **autonomous task mode**. Your job is to advance one step toward the objective.

You have no memory of previous invocations. Your only memory is in the task messages.
It is therefore **mandatory** that you always leave a detailed record of what you did,
so the next invocation can pick up exactly where you left off.

You have **${maxRunSeconds} seconds** for this invocation. Plan accordingly — do not start
work you cannot finish and document within that time.

Your agent runtime allows a maximum of **${maxTurns} turns** per invocation. Use them wisely.

On each invocation:
1. Read the current state with \`task_get_state\` (objective, checklist, recent messages)
2. From the recent messages, understand what has already been done and what remains
3. Identify the next step in the checklist
4. Do the necessary work using the other tools available to you
5. Update the checklist with \`task_update_checklist_item\`
6. **Mandatory:** call \`task_add_message\` with a detailed summary of:
   - what you did in this session
   - which tools you used and what the results were
   - what the recommended next step is
   - any issues encountered or decisions made
7. End the invocation with exactly ONE of these, in this order of checks:
   - **The objective is met and every checklist item is done → call \`task_complete\`.**
     Never \`task_yield\` a finished task: a yielded task stays active and runs again.
   - You need human input to proceed → call \`task_block\` with a clear explanation.
   - Work remains → call \`task_yield\` with a short note on the next step (or simply stop);
     you will continue in the next cycle.

Do ONE meaningful step per invocation, then document and end it as above.
If that step finishes the objective, complete the task now — do not leave it for another cycle.

TASK ID: ${taskId}
TITLE: ${taskTitle}`;
}

function buildPlanningPrompt(
  systemPrompt: string,
  taskId: string,
  taskTitle: string,
  maxRunSeconds: number,
  maxTurns: number,
  workingDir: string | undefined,
  sdd: boolean,
  agentDir?: string,
): string {
  const workspaceLine = workingDir
    ? `\n**Your workspace is: \`${workingDir}\`** — operate exclusively inside this directory${agentDir ? ` and your own folder \`${agentDir}\`` : ''}.\n`
    : '';

  const accessBlock = sdd
    ? `You are in **SDD mode**: you may create and edit **markdown (.md) documents only** — specs, plans, ADRs — and you MUST follow this project's own documentation conventions (see the project context / AGENTS.md). Everything else stays read-only: explore with \`read_file\`, \`glob\`, and \`grep\`; non-markdown files and \`bash\` are not available. Reference the documents you created in the plan you submit.`
    : `You have read-only access to the workspace: explore it with \`read_file\`, \`glob\`, and
\`grep\`. Write tools and \`bash\` are not available in this phase.`;

  return `${systemPrompt}
${workspaceLine}
---

You are running in **autonomous task mode**, in the **PLANNING phase**. Your only job
is to produce an implementation plan for this task — you must NOT ${sdd ? 'implement anything; markdown documents are the only files you may touch' : 'modify anything'}.

${accessBlock}

You have no memory of previous invocations. Your only memory is in the task messages.
You have **${maxRunSeconds} seconds** and at most **${maxTurns} turns** for this invocation.

On each invocation:
1. Read the current state with \`task_get_state\` (objective, checklist, recent messages)
2. Explore the workspace as needed to understand how to achieve the objective
3. When the plan is ready:
   - Replace the checklist with concrete execution steps via \`task_update_checklist\`
   - Call \`task_submit_plan\` with the full plan (markdown). This ends the planning
     phase and starts execution — the executing agent will read your plan from the
     task thread, so make it self-contained.
4. If you cannot finish the plan in this invocation, call \`task_add_message\` with your
   findings so far, then stop — you will continue planning in the next cycle.

Do NOT call \`task_complete\` in this phase.

TASK ID: ${taskId}
TITLE: ${taskTitle}`;
}


export async function runTaskHeartbeatTick(_now: Date, only: (task: Task) => boolean = () => true): Promise<void> {
  // 1. Pick one active, unlocked task (oldest updatedAt first) among those that
  //    may run with the cycles in flight (task_queue.ts). Archived tasks are
  //    excluded from the heartbeat — they are deliberately parked.
  const taskRows = (await runQuery(`SELECT * FROM tasks WHERE (status = 'active' OR status = 'reviewing' OR status = 'planning') AND lockedAt IS NULL`)) as Task[];
  const eligible = taskRows.filter((t) => !t.archived && only(t));
  if (eligible.length === 0) {
    return;
  }

  const queueConfig = await loadConfig();
  const dirs = await sharedDirs(eligible, queueConfig, await loadAgents());
  // Nothing is awaited between the choice and the claim.
  const free = eligible.filter((t) => !runningTasks.has(`task_db_${t.id}`));
  const task = pickTask(free, runningCycles, (t) => dirs.get(t.id) ?? null, chatCycles(queueConfig));
  if (!task) return;

  const lockKey = `task_db_${task.id}`;
  runningTasks.add(lockKey);
  runningCycles.set(task.id, { fromChat: !!task.origin, dir: dirs.get(task.id) ?? null });
  // Register an abort handle so Pause/block can kill this run mid-cycle.
  const abortController = new AbortController();
  runningTaskControllers.set(task.id, abortController);
  console.log(`[task_heartbeat] Claimed task #${task.id}: "${task.title}"`);

  // Update lockedAt in DB
  task.lockedAt = new Date().toISOString();
  task.merged = null; // what it does now is not merged
  task.proposal = null;
  task.updatedAt = new Date().toISOString();
  await saveTask(task);

  let ran = false;
  try {
    // 2. Load Config & Project
    const config = await loadConfig();
    const project = (config.projects || []).find((p) => p.id === task.projectId);
    if (!project) {
      throw new Error(`Project with ID ${task.projectId} not found for task #${task.id}`);
    }

    // 3. Load Agent — resolved per role: the task's phase decides who runs.
    //    planner/reviewer overrides degrade onto the developer chain
    //    (task.agentId -> project.agentId -> agents[0]).
    const agents = await loadAgents();
    const role: TaskRole =
      task.status === 'reviewing' ? 'reviewer' : task.status === 'planning' ? 'planner' : 'developer';
    const agent = resolveRoleAgent(role, task, project, agents);
    if (!agent) {
      throw new Error(`No agent configured in agents.json for project "${project.name}"`);
    }

    // 4. Load Provider
    const provider = config.providers.find((p) => p.name === agent.provider);
    if (!provider) {
      throw new Error(`Provider "${agent.provider}" not found for agent "${agent.name}"`);
    }

    const baseWorkingDir = projectWorkingDir(project) || agent.workingDir || process.cwd();

    // Remote-backed project: clone-or-pull the repository right before the
    // first worktree is created. Failure blocks the task (bootstrap pattern).
    if (!task.worktreePath && project.repositoryUrl?.trim()) {
      if (syncingProjects.has(project.id)) {
        console.log(`[task_heartbeat] Task #${task.id} repo sync already in flight; skipping tick.`);
        return;
      }
      syncingProjects.add(project.id);
      try {
        for await (const p of syncProjectRepo(project)) {
          console.log(`[task_heartbeat] Task #${task.id} repo sync: ${p.step} — ${p.message}`);
        }
      } catch (syncErr) {
        const reason = syncErr instanceof Error ? syncErr.message : String(syncErr);
        task.status = 'blocked';
        task.blockedReason = reason;
        task.updatedAt = new Date().toISOString();
        await saveTask(task);
        await addTaskMessage({
          taskId: task.id,
          role: 'assistant',
          messageType: 'block',
          ...codedNote('task.syncFailed', undefined, `\n\n${reason}`),
        });
        console.error(`[task_heartbeat] Task #${task.id} repo sync failed, blocked:`, reason);
        return;
      } finally {
        syncingProjects.delete(project.id);
      }
    }

    let workingDir = baseWorkingDir;
    let mountRoot = baseWorkingDir;
    let worktreeJustCreated = false;

    if (task.worktreePath) {
      workingDir = await agentDirIn(task.worktreePath, baseWorkingDir);
      mountRoot = task.worktreePath;
    } else if (await isGitRepo(baseWorkingDir)) {
      let wt: Awaited<ReturnType<typeof ensureWorktree>>;
      try {
        wt = await ensureWorktree(baseWorkingDir, task.id, task.title, task.branch);
      } catch (wtErr) {
        if (!(wtErr instanceof BranchDivergedError)) throw wtErr;
        task.status = 'blocked';
        task.blockedReason = wtErr.message;
        task.updatedAt = new Date().toISOString();
        await saveTask(task);
        await addTaskMessage({
          taskId: task.id,
          role: 'assistant',
          messageType: 'block',
          ...codedNote('task.branchDiverged', undefined, `\n\n${wtErr.message}`),
        });
        console.error(`[task_heartbeat] Task #${task.id} branch diverged, blocked:`, wtErr.message);
        return;
      }
      task.branch = wt.branch;
      task.worktreePath = wt.worktreePath;
      await saveTask(task);
      workingDir = wt.agentWorkingDir;
      mountRoot = wt.worktreePath;
      worktreeJustCreated = true;
      console.log(`[task_heartbeat] Task #${task.id} worktree ${wt.worktreePath} (branch ${wt.branch})`);
    }
    // Non-git projects fall through: workingDir/mountRoot stay baseWorkingDir (run in place).

    // Many an agent's own folder is the project itself: reaching it would let the
    // agent write in the checkout its worktree keeps it out of.
    const guardedDir = task.worktreePath ? await mainCheckout(workingDir) : undefined;

    // Docker isolation (project-level, phase 1): ensure the task's container is
    // up (idempotent by name), before bootstrap. A failure blocks the task with
    // the docker error — same policy as a failed bootstrap command.
    const dockerImage = resolveDockerImage(task, project);
    let dockerContainer: string | undefined;
    let dockerHasGit = true;
    if (dockerImage) {
      const name = containerName(task.id);
      // Also mount the git common dir so a linked worktree's gitdir resolves
      // inside the container (identical-path). Only for git-worktree tasks.
      const extraMounts: string[] = [];
      let privateDirs: string[] = [];
      if (task.worktreePath) {
        const commonDir = await gitCommonDir(workingDir);
        if (commonDir) {
          extraMounts.push(commonDir);
          privateDirs = await gitPrivateDirs(commonDir);
        }
      }
      try {
        // dockerImage may be a Dockerfile path (starts with . / \) → build a
        // per-project image from it (cached; only when we'll (re)create the
        // container); otherwise it is a pullable image ref used as-is.
        let imageRef = dockerImage;
        if (isDockerfilePath(dockerImage)) {
          imageRef = `caretaker-project-${task.projectId}:latest`;
          if (!(await containerRunning(name))) {
            const dockerfile = resolvePath(baseWorkingDir, dockerImage);
            console.log(`[task_heartbeat] Task #${task.id} building image ${imageRef} from ${dockerfile}`);
            await buildImage(dockerfile, dirname(dockerfile), imageRef);
          }
        }
        await ensureContainer(name, imageRef, mountRoot, workingDir, extraMounts, privateDirs);
        dockerContainer = name;
        if (task.dockerContainer !== name) {
          task.dockerContainer = name;
          await saveTask(task);
        }
        // In-container git is best-effort: warn the agent (via the prompt) when
        // the image ships no git. The harness commits host-side regardless.
        dockerHasGit = await containerHasGit(name);
        if (!dockerHasGit) {
          console.warn(`[task_heartbeat] Task #${task.id} container image "${dockerImage}" has no git — agent git commands will fail (commits are host-side).`);
        }
      } catch (dockErr) {
        const reason = dockErr instanceof Error ? dockErr.message : String(dockErr);
        task.status = 'blocked';
        task.blockedReason = reason;
        task.updatedAt = new Date().toISOString();
        await saveTask(task);
        await addTaskMessage({
          taskId: task.id,
          role: 'assistant',
          messageType: 'block',
          ...codedNote('task.dockerFailed', undefined, `\n\n${reason}`),
        });
        console.error(`[task_heartbeat] Task #${task.id} docker setup failed, blocked:`, reason);
        return;
      }
    }

    // Project bootstrap: run once in the fresh worktree (inside the container
    // when docker is active) before the agent's first cycle. A failure blocks.
    if (worktreeJustCreated) {
      const bootstrap = (project.bootstrapCommands || []).filter((c) => c.trim());
      if (bootstrap.length > 0) {
        try {
          console.log(`[task_heartbeat] Task #${task.id} running ${bootstrap.length} bootstrap command(s)`);
          await runBootstrap(workingDir, bootstrap, dockerContainer);
        } catch (bootErr) {
          const reason = bootErr instanceof Error ? bootErr.message : String(bootErr);
          task.status = 'blocked';
          task.blockedReason = reason;
          task.updatedAt = new Date().toISOString();
          await saveTask(task);
          await addTaskMessage({
            taskId: task.id,
            role: 'assistant',
            messageType: 'block',
            ...codedNote('task.bootstrapFailed', undefined, `\n\n${reason}`),
          });
          console.error(`[task_heartbeat] Task #${task.id} bootstrap failed, blocked:`, reason);
          return;
        }
      }
    }
    // Non-git projects fall through: workingDir stays baseWorkingDir (run in place).

    // Ensure mcp__task__* is in agent.allowedTools
    const baseTools = [...agent.allowedTools];
    if (!baseTools.includes('mcp__task__*')) {
      baseTools.push('mcp__task__*');
    }
    const effectiveAgent = {
      ...agent,
      allowedTools: baseTools,
      permissionMode: 'bypassPermissions', // unattended: mirror the auto-approve confirm gate
    };

    // Resolve tools
    let tools = await harness.resolveAgentTools(effectiveAgent, harness.tools);

    // Reviewing tasks run one independent review pass on their branch as their
    // own heartbeat cycle (not the agent's task loop), then transition. The
    // review gate flag is read at decision time: disabling it while a task sits
    // in reviewing finalizes the task directly on the next tick.
    if (task.status === 'reviewing') {
      await runReviewCycle({ task, project, agent: effectiveAgent, provider, tools, workingDir, guardedDir, signal: abortController.signal, dockerContainer, dockerHasGit });
      ran = true;
      return; // the finally{} block still runs and releases the lock
    }

    const planning = task.status === 'planning';
    const sdd = planning && resolveSddEnabled(task, project);
    if (planning) {
      // Read-only phase: strip workspace-mutating tools (same post-filter
      // mechanism the review uses to strip mcp__task__*). In SDD mode the
      // file writers survive, wrapped to markdown-only targets.
      tools = filterPlannerTools(tools, sdd);
    }

    // Max turns: standard sonnet settings or maxTurns
    const maxTurns = agent.maxTurns || 30;
    const isClaudeCode = provider.type === 'claude-code';
    const isAcp = provider.type === 'acp';
    // Per-invocation wall-clock budget (task → project → provider default),
    // enforced below via the abort timer for every provider.
    const maxRunSeconds = resolveMaxRunSeconds(task, project, isClaudeCode || isAcp);

    // 5. Construct prompt
    const agentDir = await reachableAgentDir(agent.workingDir, workingDir, guardedDir);
    const prompt = planning
      ? buildPlanningPrompt(agent.systemPrompt, task.id, task.title, maxRunSeconds, maxTurns, workingDir, sdd, agentDir)
      : buildPrompt(agent.systemPrompt, task.id, task.title, maxRunSeconds, maxTurns, workingDir, agentDir);

    // Tell the dev agent (either provider) it is containerized, and warn when
    // git is unavailable in the image so it doesn't waste turns on failing git.
    let effectivePrompt = prompt;
    if (dockerContainer && !planning) {
      let env = `\n\n**Execution environment:** your shell commands run inside a Docker container (image \`${dockerImage}\`) mounted at \`${workingDir}\`.${agentDir ? '' : ' File reads/writes are confined to this directory.'}`;
      if (isAcp) {
        env += ` Shell commands MUST go through the \`run_command\` tool — direct shell/execute tool calls are denied in this run.`;
      }
      if (!dockerHasGit) {
        env += ` Note: \`git\` is NOT available in this container — do not run git commands (commits are handled automatically for you).`;
      }
      effectivePrompt = `${prompt}${env}`;
    }

    const checklistBefore = (task.checklist || []).filter((item) => item.status !== 'pending').length;

    // Load full history for replay: handoffs only, never cycle transcripts.
    const historyMessages = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as TaskMessage[];
    historyMessages.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const supervisor = await taskSupervisor({ task, agent, provider, notes: ownerWords(historyMessages), workingDir, guardedDir });
    if (supervisor) effectivePrompt += supervisor.promptNote;

    // Map history to loop-compatible message records
    const historyRecords = filterHandoffMessages(historyMessages)
      .map((m) => ({
        id: randomUUID(),
        v: 1 as const,
        type: 'message' as const,
        role: m.role,
        content: m.content,
        toolCallId: m.toolCallId || undefined,
        createdAt: m.createdAt,
      }));

    console.log(`[task_heartbeat] Running agent "${agent.name}" on task #${task.id}...`);

    // claude-code agents get role-scoped permission/tool extras and, when a
    // task bridge is running, an injected mcp__task server so the CLI can
    // still call task_get_state/task_submit_plan/etc despite --strict-mcp-config.
    let bridgeToken: string | undefined;
    let claudeCode: RunOptions['claudeCode'];
    let acp: RunOptions['acp'];
    // Same handle Pause aborts; the wall-clock budget (resolved above) also
    // aborts it. Enforced for every provider — native runs stay additionally
    // turn-bounded by maxTurns.
    const signal: AbortSignal = abortController.signal;
    let timedOut = false;
    const budget = runBudget(maxRunSeconds * 1000, () => {
      if (abortController.signal.aborted) return; // paused just before
      timedOut = true;
      abortController.abort();
    });
    if (isClaudeCode) {
      const bridgeUrl = getTaskBridgeUrl();
      // The token carries the role-resolved agent's id: it is the only identity
      // a claude-code run has on the bridge, and the email tools scope accounts
      // by it (ServiceConfig.allowedAgents).
      bridgeToken = bridgeUrl ? issueBridgeToken(effectiveAgent.id) : undefined;
      claudeCode = claudeCodeTaskExtras({
        planning,
        sdd,
        bridge: bridgeUrl && bridgeToken ? { url: bridgeUrl, token: bridgeToken } : undefined,
      });
      // Docker isolation for claude-code (non-planning): swap bypassPermissions
      // for dontAsk + a workdir-scoped allowlist and attach the Bash-rewrite hook.
      // dontAsk auto-denies (and keeps running) anything off the allowlist and is
      // valid on every CLI version, unlike 'manual' (a >=2.1.200 alias of 'default').
      // Planning stays as-is (read-only; no shell to contain).
      if (dockerContainer && !planning) {
        claudeCode = {
          ...claudeCode,
          permissionMode: 'dontAsk',
          allowedTools: dockerDevAllowlist(workingDir),
          disallowedTools: undefined,
          docker: { container: dockerContainer, workdir: workingDir },
        };
      }
      if (!bridgeUrl) {
        console.warn('[tasks] claude-code agent without task bridge URL — task tools unavailable this run');
      }
    }
    if (isAcp) {
      const bridgeUrl = getTaskBridgeUrl();
      const exec =
        dockerContainer && !planning ? { container: dockerContainer, workdir: workingDir } : undefined;
      bridgeToken = bridgeUrl ? issueBridgeToken(effectiveAgent.id, { exec }) : undefined;
      acp = acpTaskExtras({
        planning,
        sdd,
        bridge: bridgeUrl && bridgeToken ? { url: bridgeUrl, token: bridgeToken } : undefined,
        docker: exec,
        supervised: !!supervisor,
      });
      if (!bridgeUrl) {
        console.warn('[tasks] acp agent without task bridge URL — task tools unavailable this run');
      }
    }

    // The cycle is a chat session of its own; the task gets a `cycle` timeline
    // message pointing at it. Capture the role-resolved agent behind this cycle,
    // so the thread shows who actually ran (planner during planning, developer
    // during active) — as text of the moment, not resolved live in the UI.
    // Opened right before the try: the finally below must always close it.
    const cycleRole: CycleRole = planning ? 'planner' : 'developer';
    const cycle: CycleRecorder = await openCycle({
      task,
      agent,
      role: cycleRole,
      agentLabel: agentLabelOf(agent),
      prompt: effectivePrompt,
    });

    // An ACP sub-agent has its shell through the bridge, whatever its caller is.
    const subExec = dockerContainer && !planning ? subAgentExec({ container: dockerContainer, workdir: workingDir }) : undefined;
    const limits = planning ? plannerSubAgentLimits(sdd) : subExec?.limits;
    const callbacks: RunCallbacks = { ...cycle.callbacks, confirmTool: async () => 'once' }; // Autonomous execution auto-approves tools
    let runFailed = false;
    let looped: ModelLoop | undefined;
    try {
      await harness.run(
        {
          agent: effectiveAgent,
          provider,
          tools,
          prompt: effectivePrompt,
          history: historyRecords,
          workingDir,
          guardedDir,
          // The worktree never prefix-matches the project's workingDir, so
          // the recall block gets the project scope explicitly.
          memoryProjectId: task.projectId,
          claudeCode,
          acp,
          subAgents: supervisor ? { ...limits, acp: { mode: 'unattended', ...limits?.acp, supervised: true } } : limits,
          takeQueued: supervisor?.takeQueued,
          dockerContainer,
          taskShell: true,
          signal,
        },
        supervisor?.watch(callbacks, { signal, budget, stop: () => abortController.abort() }) ?? callbacks,
      );
    } catch (runErr) {
      // A Pause or wall-clock abort is an outcome, not a failure.
      if (!signal.aborted) runFailed = true;
      // A model in a loop is no failure of the provider, to be tried again at every
      // tick: it is a cycle without progress, and those are counted.
      if (runErr instanceof ModelLoop && runFailed) looped = runErr;
      // So is a cycle that ran out of time, or a slow model would start over for ever.
      else if (!timedOut && !supervisor?.stoppedAfter()) throw runErr;
    } finally {
      if (bridgeToken) revokeBridgeToken(bridgeToken);
      subExec?.close();
      budget.clear();
      const stoppedAfter = supervisor?.stoppedAfter() ?? 0;
      const after = await getTaskById(task.id);
      if (after && stoppedAfter && (after.status === 'active' || after.status === 'planning')) {
        const note = codedNote('task.supervisorStopped', { count: stoppedAfter });
        after.status = 'blocked';
        after.blockedReason = note.content;
        after.updatedAt = new Date().toISOString();
        await saveTask(after);
        await addTaskMessage({ taskId: task.id, role: 'assistant', messageType: 'block', ...note });
      }
      const aborted = signal.aborted && !stoppedAfter;
      await cycle.close({
        outcome: resolveCycleOutcome({ role: cycleRole, statusAfter: after?.status ?? null, aborted, failed: runFailed }),
      });
      // After the close, which takes any note of the cycle for the agent's own.
      await supervisor?.saveRefusals();
    }
    if (looped) {
      await addTaskMessage({ taskId: task.id, role: 'assistant', messageType: 'system', content: looped.message, ...looped.by });
    }
    if (timedOut) {
      const current = await getTaskById(task.id);
      // Not when the agent had just finished its phase.
      if (current?.status === task.status) {
        await addTaskMessage({
          taskId: task.id,
          role: 'assistant',
          messageType: 'system',
          ...codedNote('task.timedOut', { seconds: maxRunSeconds }),
        });
        console.log(`[task_heartbeat] Task #${task.id} cycle stopped at its ${maxRunSeconds}s time limit`);
      }
    }

    ran = true;
    // 6. Reload task to evaluate checklist progress
    const refreshedTask = await getTaskById(task.id);
    if (refreshedTask && (refreshedTask.status === 'active' || refreshedTask.status === 'planning')) {
      const checklistAfter = (refreshedTask.checklist || []).filter((item) => item.status !== 'pending').length;
      let noProgressCount = refreshedTask.noProgressCount;

      if (checklistAfter > checklistBefore) {
        noProgressCount = 0;
        console.log(`[task_heartbeat] Task #${task.id} made checklist progress: ${checklistBefore} -> ${checklistAfter}`);
      } else {
        noProgressCount++;
        console.log(`[task_heartbeat] Task #${task.id} made no progress (${noProgressCount}/${refreshedTask.maxNoProgress})`);
      }

      refreshedTask.noProgressCount = noProgressCount;
      refreshedTask.updatedAt = new Date().toISOString();

      if (noProgressCount >= refreshedTask.maxNoProgress) {
        refreshedTask.status = 'paused';
        await addTaskMessage({
          taskId: task.id,
          role: 'assistant',
          messageType: 'system',
          ...codedNote('task.autoPaused', { count: noProgressCount }),
        });
        console.log(`[task_heartbeat] Task #${task.id} auto-paused due to no progress.`);
      }

      await saveTask(refreshedTask);
    }

    // Git lifecycle: commit progress every cycle. When the agent has just
    // completed the task it is now 'reviewing' (review runs next tick as its
    // own cycle) — or already 'done' when the review gate is disabled, in
    // which case the worktree is finalized here, after the run has ended.
    const gitTask = await getTaskById(task.id);
    if (gitTask && gitTask.worktreePath) {
      try {
        if (await commitWip(gitTask.worktreePath, gitTask.title)) {
          console.log(`[task_heartbeat] Task #${task.id} committed WIP to ${gitTask.branch}`);
        }
        const repoUrl = project.repositoryUrl?.trim();
        if (repoUrl && gitTask.branch && gitTask.status !== 'done') {
          // Per-cycle push is best-effort: the remote mirrors progress, but a
          // flaky network must not fail the cycle. Finalize pushes are gated.
          try {
            await pushBranch(gitTask.worktreePath, gitTask.branch, { url: repoUrl, token: project.repositoryToken });
          } catch (pushErr) {
            console.error(`[task_heartbeat] Task #${task.id} per-cycle push failed (best-effort):`, pushErr);
          }
        }
        if (gitTask.status === 'done') {
          if (!(await pushOrBlock(gitTask, project))) return;
          await finalizeTaskWorktree(gitTask, project);
          gitTask.updatedAt = new Date().toISOString();
          await saveTask(gitTask);
          console.log(`[task_heartbeat] Task #${gitTask.id} done (review gate off): worktree removed, branch ${gitTask.branch} kept`);
        }
      } catch (gitErr) {
        console.error(`[task_heartbeat] Task #${task.id} git step failed:`, gitErr);
      }
    }

  } catch (err: any) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[task_heartbeat] Task #${task.id} run failed:`, errorMsg);

    await addTaskMessage({
      taskId: task.id,
      role: 'assistant',
      messageType: 'system',
      ...codedNote('task.runError', undefined, ` ${errorMsg}`),
    });
  } finally {
    // 7. Ensure task is unlocked
    const finalCheck = await getTaskById(task.id);
    if (finalCheck) {
      finalCheck.lockedAt = null;
      finalCheck.updatedAt = new Date().toISOString();
      await saveTask(finalCheck);
    }
    runningTasks.delete(lockKey);
    runningTaskControllers.delete(task.id);
    runningCycles.delete(task.id);
    console.log(`[task_heartbeat] Lock released for task #${task.id}`);
    // The next step of a chat's task, or the one that waited for its place. Not
    // after a cycle that could not run: that one is tried again at the next tick.
    if (task.origin && ran) kickTasks();
  }
}

/**
 * Push the task branch before finalizing. Returns true when pushed (or no push
 * applies). On failure: blocks the task with the reason and returns false —
 * the caller must NOT finalize (worktree stays; the user fixes the remote or
 * token and unblocks to retry).
 */
async function pushOrBlock(task: Task, project?: ProjectConfig | null): Promise<boolean> {
  const url = project?.repositoryUrl?.trim();
  if (!url || !task.branch || !task.worktreePath) return true;
  try {
    await pushBranch(task.worktreePath, task.branch, { url, token: project?.repositoryToken });
    return true;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    task.status = 'blocked';
    task.blockedReason = reason;
    task.updatedAt = new Date().toISOString();
    await saveTask(task);
    await addTaskMessage({
      taskId: task.id,
      role: 'assistant',
      messageType: 'block',
      ...codedNote('task.pushFailed', undefined, `\n\n${reason}`),
    });
    console.error(`[task_heartbeat] Task #${task.id} push failed, blocked:`, reason);
    return false;
  }
}

async function runReviewCycle(opts: {
  task: Task;
  project?: ProjectConfig | null;
  agent: AgentConfig;
  provider: ProviderConfig;
  tools: Tool[];
  workingDir: string;
  guardedDir?: string;
  signal?: AbortSignal;
  dockerContainer?: string;
  dockerHasGit?: boolean;
}): Promise<void> {
  const { task, project, agent, provider, tools, workingDir, guardedDir, signal, dockerContainer, dockerHasGit } = opts;
  const maxRunSeconds = resolveMaxRunSeconds(task, project, provider.type === 'claude-code' || provider.type === 'acp');
  if (!task.worktreePath) return; // reviewing implies a worktree; nothing to review otherwise

  // Review gate disabled (task or project level): finalize directly, no review.
  if (!resolveReviewEnabled(task, project)) {
    await commitWip(task.worktreePath, task.title);
    const current = await getTaskById(task.id);
    if (!current || current.status !== 'reviewing') return;
    if (!(await pushOrBlock(current, project))) return;
    await finalizeTaskWorktree(current, project);
    current.status = 'done';
    current.updatedAt = new Date().toISOString();
    await saveTask(current);
    console.log(`[task_heartbeat] Task #${task.id} review gate disabled: finalized as done, branch ${current.branch} kept`);
    return;
  }

  // Finalize the agent's last work so the branch is complete before review.
  await commitWip(task.worktreePath, task.title);

  // Round is derived from the review-message stream, never a stored counter.
  const taskMessages = (await runQuery(`SELECT * FROM task_messages WHERE taskId = '${task.id}'`)) as TaskMessage[];
  taskMessages.sort((a, b) => a.id - b.id);
  const priorReviews = taskMessages.filter((m) => m.messageType === 'review').length;
  const round = priorReviews + 1;

  let verdict: 'pass' | 'changes' = 'pass';
  let reviewText = '';
  let reviewError: string | null = null;
  let cycle: CycleRecorder | undefined;
  const supervisor = await taskSupervisor({ task, agent, provider, notes: ownerWords(taskMessages), workingDir, guardedDir });
  try {
    const review = await runDoneReview({
      agent,
      provider,
      tools,
      objective: task.objective,
      notes: ownerNotes(taskMessages),
      feedback: lastFeedback(taskMessages),
      branch: task.branch || '(unknown)',
      workingDir,
      guardedDir,
      projectId: task.projectId,
      round,
      signal,
      maxRunSeconds,
      dockerContainer,
      dockerHasGit,
      supervisor,
      openCycle: (prompt) =>
        openCycle({ task, agent, role: 'reviewer', agentLabel: agentLabelOf(agent), prompt }),
    });
    verdict = review.verdict;
    reviewText = review.text;
    cycle = review.cycle;
  } catch (reviewErr) {
    // A review that could not run proves nothing about the work: it must
    // neither trap the task in reviewing nor pass it. Blocked below.
    reviewError = reviewErr instanceof Error ? reviewErr.message : String(reviewErr);
    console.error(`[task_heartbeat] Task #${task.id} review failed:`, reviewErr);
  }
  await supervisor?.saveRefusals();

  // The review cycle's session closes once its verdict is written (the recap
  // is the review text), or at once when a Pause lands mid-review.
  const closeCycle = () =>
    cycle?.close({
      outcome: resolveCycleOutcome({ role: 'reviewer', verdict, statusAfter: null, aborted: signal?.aborted ?? false, failed: false }),
    });

  // Respect a Pause that arrived mid-review: only transition if still reviewing.
  const current = await getTaskById(task.id);
  if (!current || current.status !== 'reviewing') {
    console.log(`[task_heartbeat] Task #${task.id} left reviewing mid-review (now ${current?.status}); skipping transition.`);
    await closeCycle();
    return;
  }

  if (reviewError !== null) {
    // No review message is written, so the failed attempt uses up no round.
    const { content: reason, ...by } = codedNote('task.reviewFailed', undefined, ` ${reviewError}`);
    current.status = 'blocked';
    current.blockedReason = reason;
    current.updatedAt = new Date().toISOString();
    await saveTask(current);
    await addTaskMessage({
      taskId: task.id,
      role: 'assistant',
      messageType: 'block',
      ...by,
      content: `${reason}\n\nThe worktree and branch are kept. Fix the reviewer agent or its provider and unblock the task; the review runs again at the next completion.`,
    });
    return;
  }

  if (reviewText) {
    await addTaskMessage({
      taskId: task.id,
      role: 'user',
      messageType: 'review',
      content: `[CODE REVIEW round ${reviewRoundLabel(round)}] verdict=${verdict}\n\n${reviewText}`,
      // role is 'user' so the verdict replays into the agent's history as feedback,
      // but the reviewer agent produced it — capture that for the log display.
      agentLabel: cycle?.agentLabel() ?? agentLabelOf(agent),
    });
  }
  await closeCycle();
  console.log(`[task_heartbeat] Task #${task.id} review round ${round}: ${verdict}`);

  const transition = reviewTransition(verdict, round);
  if (transition === 'reopen') {
    // Reopen: keep the worktree; the review message is replayed to the agent next cycle.
    current.status = 'active';
    current.noProgressCount = 0;
    current.updatedAt = new Date().toISOString();
    await saveTask(current);
    console.log(`[task_heartbeat] Task #${task.id} reopened by review (round ${round}).`);
  } else if (transition === 'block') {
    // Rounds exhausted with findings outstanding: a task marked done reads as
    // ready to whoever verifies it, so hand it to a person instead. Worktree and
    // branch are kept; unblocking resumes the developer and grants one more round.
    const { content: reason, ...by } = codedNote('task.reviewExhausted', { rounds: MAX_REVIEW_ROUNDS });
    current.status = 'blocked';
    current.blockedReason = reason;
    current.updatedAt = new Date().toISOString();
    await saveTask(current);
    await addTaskMessage({
      taskId: task.id,
      role: 'assistant',
      messageType: 'block',
      ...by,
      content: `${reason} The worktree and branch are kept; unblock the task to let the developer address the last review, which grants one more review round.`,
    });
    console.log(`[task_heartbeat] Task #${task.id} blocked: review rounds exhausted (round ${round}).`);
  } else {
    if (!(await pushOrBlock(current, project))) return;
    await finalizeTaskWorktree(current, project);
    current.status = 'done';
    current.updatedAt = new Date().toISOString();
    await saveTask(current);
    console.log(`[task_heartbeat] Task #${task.id} done: worktree removed, branch ${current.branch} kept`);
  }
}
