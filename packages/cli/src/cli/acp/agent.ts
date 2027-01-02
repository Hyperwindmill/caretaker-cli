// caretaker as an ACP agent: an editor (Zed, or any other ACP client) starts
// `caretaker acp` and talks to caretaker's own agents over stdio. The other
// direction, caretaker driving someone else's ACP agent, is harness/acp_*.ts.
//
// The conversation is an ordinary chat session of the store, under the same id
// as the ACP session, so the web app and the TUI list it too. Its working
// directory is the editor's project, whatever the agent's own one is.

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  agent as acpAgent,
  PROTOCOL_VERSION,
  RequestError,
  type AgentApp,
  type AgentContext,
  type PromptResponse,
  type RequestPermissionRequest,
  type SessionConfigOption,
  type SessionInfo,
  type SessionUpdate,
  type ToolCallContent,
} from '@agentclientprotocol/sdk/unstable';
import { compactRequest, listSlashEntries, withCompact } from '../../commands/slash.js';
import { ConfirmGateState } from '../../harness/confirm_gate.js';
import { run, type ConfirmDecision } from '../../harness/loop.js';
import { chatInputRecord } from '../../harness/message_queue.js';
import { onReasoningChange, reasoningMenu } from '../../harness/reasoning.js';
import {
  Approvals,
  CallLog,
  canBeSupervised,
  review,
  supervisorOn,
  supervisorStatus,
} from '../../harness/supervisor/chat.js';
import { resolveAgentTools } from '../../harness/tools/index.js';
import { tools as toolRegistry } from '../../harness/tools/instance.js';
import { cliVersion } from '../../lib/version.js';
import {
  appendMessage,
  computeContextUsage,
  createSession,
  listForAgent,
  readSession,
  saveAttachment,
  updateSessionReasoning,
} from '../../session/index.js';
import type { Session } from '../../session/types.js';
import { loadAgents, loadConfig } from '../../store/json.js';
import type { AgentConfig, ProviderConfig } from '../../types.js';
import { sessionDir } from '../../session/folders.js';
import { sessionRunScope } from '../web/session_scope.js';
import { canOpenBrowser, firstUsableAgent, runSetup } from './setup.js';
import {
  compactionUpdate,
  doubtContent,
  promptToInput,
  replayUpdates,
  terminalCards,
  toolCallFields,
  toolResultUpdate,
} from './updates.js';

const AGENT_OPTION = 'agent';
const ANSWERS_OPTION = 'confirmations';
const REASONING_OPTION = 'reasoning';
/** Stands for '' (nothing sent), which is no name for a choice. */
const AUTOMATIC = 'automatic';
/** How long the options wait for a provider to say its levels. */
const LEVELS_WAIT_MS = 1_000;

/** The credentials are those of caretaker's providers, so what an editor calls
 *  signing in is configuring caretaker, which `authenticate` does from this
 *  process. The `terminal` type reruns our command instead, and only Zed is known
 *  to do it as ACP says, adding `args` to it: JetBrains puts them in place of the
 *  command's own (`node --setup`). So the others get it only without a browser,
 *  where `authenticate` would have nothing to open. */
const SETUP_METHOD = {
  id: 'setup',
  name: 'Set up caretaker',
  description: 'Opens caretaker in the browser, to add a model provider and create an agent.',
};
/** Not RequestError.authRequired, which puts "Authentication required" before the text. */
const needsSetup = () =>
  new RequestError(-32000, 'caretaker needs a model provider and an agent before it can chat.');

interface AcpSession {
  id: string;
  cwd: string;
  agentId: string;
  /** Whether the store has it. Until the first message the agent can still be
   *  changed, and an editor that only opens its panel leaves no empty session. */
  saved: boolean;
  running: AbortController | null;
  /** What was allowed "always", for as long as the agent's rules stay the same. */
  gate: { rules: string; state: ConfirmGateState } | null;
  /** Whether the supervisor answers here; unset, as the agent's settings say.
   *  Not saved on the agent: Zed sets the last choice again on every new
   *  thread, which would undo the one made in caretaker. */
  supervised?: boolean;
  /** The level chosen before the first message, then kept in the stored session. */
  reasoning?: string;
  client: AgentContext;
  /** The options as the client last had them. */
  options?: string;
}

/** Fails with a text the editor shows as it is. */
function refuse(message: string): never {
  throw new RequestError(-32603, message);
}

/** Read again at every turn: the agents are edited in caretaker while the editor stays open. */
async function loadRuntime(
  agentId: string,
): Promise<{ agent: AgentConfig; provider: ProviderConfig }> {
  const [agents, config] = await Promise.all([loadAgents(), loadConfig()]);
  const agent = agents.find((a) => a.id === agentId);
  if (!agent) refuse('This agent no longer exists in caretaker.');
  const provider = config.providers.find((p) => p.name === agent.provider);
  if (!provider)
    refuse(
      `Agent "${agent.name}" uses provider "${agent.provider}", which is missing from caretaker's settings.`,
    );
  return { agent, provider };
}

async function findSession(id: string): Promise<Session | null> {
  // The id becomes a file name.
  if (!/^[\w-]+$/.test(id)) return null;
  for (const agent of await loadAgents()) {
    const found = await readSession(agent.id, id).catch(() => null);
    if (found && !found.meta.taskId) return found;
  }
  return null;
}

/** `defaultAgent` is the name of the agent new sessions start with; unset, the first one. */
export function createAcpAgent(
  defaultAgent?: string,
  setup = runSetup,
  hasBrowser = canOpenBrowser(),
): AgentApp {
  const sessions = new Map<string, AcpSession>();
  let drawsTerminals = false;
  let drawsCompactions = false;
  let setupInTerminal = false;
  let settingUp: AbortController | null = null;
  const cards = (cwd: string) => (drawsTerminals ? terminalCards(cwd) : (u: SessionUpdate) => u);

  const get = (id: string): AcpSession => {
    const s = sessions.get(id);
    if (!s) throw RequestError.sessionNotFound(id);
    return s;
  };

  /** How much the model reasons. Not there for a model without levels. A chosen
   *  level that this one lacks is kept and counts as automatic: Zed sets the last
   *  choice again on every new thread, whatever its agent. */
  const reasoningOption = async (
    s: AcpSession,
    agent: AgentConfig,
    provider: ProviderConfig,
  ): Promise<SessionConfigOption | null> => {
    const asking = reasoningMenu(agent, provider, s.saved ? s.id : undefined).catch(() => null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(resolve, LEVELS_WAIT_MS, 'late');
    });
    const menu = await Promise.race([asking, late]);
    clearTimeout(timer);
    if (menu === 'late') void asking.then((m) => m && refreshOptions(s));
    if (menu === 'late' || !menu?.levels.length) return null;
    const stored = s.saved ? (await readSession(s.agentId, s.id)).meta.reasoning : s.reasoning;
    const chosen = stored ?? agent.reasoning ?? '';
    const nameOf = (value: string) =>
      value === 'on' ? 'On' : value === 'off' ? 'Off' : menu.levels.find((l) => l.value === value)?.name;
    const offered = menu.levels.some((l) => l.value === chosen);
    const own = chosen === '' ? nameOf(menu.current) : undefined;
    return {
      type: 'select',
      id: REASONING_OPTION,
      name: 'Reasoning',
      description:
        chosen && !offered
          ? `"${chosen}" is not available with this model, which works on automatic.`
          : 'How much the model reasons before it answers. Counts from the next message.',
      category: 'thought_level',
      currentValue: offered ? chosen : AUTOMATIC,
      options: [
        { value: AUTOMATIC, name: own ? `Automatic (${own})` : 'Automatic' },
        ...menu.levels.map((l) => ({
          value: l.value,
          name: nameOf(l.value) ?? l.value,
          description: l.description,
        })),
      ],
    };
  };

  /** Who answers the confirmations, the reasoning level and the agent. A conversation belongs to one
   *  agent, as in caretaker's other chats, so once it has started that agent is
   *  the only choice left. The categories only place them: Zed shows one option
   *  of each and hides the others in a menu, and Shift+Tab switches `mode`. */
  const configOptions = async (s: AcpSession): Promise<SessionConfigOption[]> => {
    const [all, config] = await Promise.all([loadAgents(), loadConfig()]);
    const agent = all.find((a) => a.id === s.agentId);
    const provider = config.providers.find((p) => p.name === agent?.provider);
    const options: SessionConfigOption[] = [];
    if (agent && canBeSupervised(provider)) {
      options.push({
        type: 'select',
        id: ANSWERS_OPTION,
        name: 'Confirmations',
        description: 'Who answers when the agent wants to use a tool set to "Ask".',
        category: 'mode',
        currentValue:
          (s.supervised ?? supervisorOn(config, agent, provider)) ? 'supervisor' : 'ask',
        options: [
          { value: 'ask', name: 'Ask me', description: 'You answer every confirmation.' },
          {
            value: 'supervisor',
            name: 'Supervisor',
            description:
              'A second model lets run what is clearly part of your request. You are asked for the rest.',
          },
        ],
      });
    }
    const reasoning = agent && provider && (await reasoningOption(s, agent, provider));
    if (reasoning) options.push(reasoning);
    options.push({
      type: 'select',
      id: AGENT_OPTION,
      name: 'Agent',
      description:
        'The caretaker agent of this conversation. It cannot be changed after the first message.',
      category: 'model',
      currentValue: s.agentId,
      options: all
        .filter((a) => !s.saved || a.id === s.agentId)
        .map((a) => ({ value: a.id, name: a.name, description: a.model || undefined })),
    });
    s.options = JSON.stringify(options);
    return options;
  };

  /** Sends the options again if they are no longer those the client has. */
  const refreshOptions = async (s: AcpSession): Promise<void> => {
    const known = s.options;
    // Not answered yet: the answer carries them.
    if (known === undefined || sessions.get(s.id) !== s) return;
    try {
      const options = await configOptions(s);
      if (s.options !== known)
        await s.client.notify('session/update', {
          sessionId: s.id,
          update: { sessionUpdate: 'config_option_update', configOptions: options },
        });
    } catch (err) {
      console.error('[acp] options not sent:', err);
    }
  };
  // An external agent says its levels only once its own session is up.
  onReasoningChange((agentId) => {
    for (const s of sessions.values()) if (s.agentId === agentId) void refreshOptions(s);
  });

  /** Whether the supervisor is on. A slow one starts now, to be ready when asked. */
  const wakeSupervisor = async (s: AcpSession): Promise<boolean> =>
    (await supervisorStatus(s.agentId, true, 'chat', s.supervised)) !== null;

  const sendCommands = async (client: AgentContext, s: AcpSession): Promise<void> => {
    const { agent, provider } = await loadRuntime(s.agentId);
    const entries = withCompact(await listSlashEntries(agent, provider), provider);
    await client.notify('session/update', {
      sessionId: s.id,
      update: {
        sessionUpdate: 'available_commands_update',
        availableCommands: entries.map((e) => ({
          name: e.name,
          description: e.description ?? '',
          ...(e.argumentHint ? { input: { hint: e.argumentHint } } : {}),
        })),
      },
    });
  };

  /** The client learns the session's id from the response, so what is about
   *  the session has to follow it. */
  const sendCommandsLater = (client: AgentContext, s: AcpSession): void => {
    setTimeout(() => {
      sendCommands(client, s).catch((err) => console.error('[acp] commands not sent:', err));
    }, 0);
  };

  const prompt = async (
    client: AgentContext,
    s: AcpSession,
    input: ReturnType<typeof promptToInput>,
    signal: AbortSignal,
  ): Promise<PromptResponse> => {
    const card = cards(s.cwd);
    const send = (u: SessionUpdate): void => {
      client
        .notify('session/update', { sessionId: s.id, update: card(u) })
        .catch((err) => console.error('[acp] update not sent:', err));
    };

    const { agent, provider } = await loadRuntime(s.agentId);
    const say = (text: string) => send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    const focus = input.attachments
      ? null
      : compactRequest(input.text, withCompact(await listSlashEntries(agent, provider), provider));
    const compactNow = focus === null ? undefined : { focus };
    const NOTHING = 'Nothing to compact: this conversation is still short.';
    if (compactNow && !s.saved) {
      say(NOTHING);
      return { stopReason: 'end_turn' };
    }
    if (!s.saved) {
      const title = input.text.length > 50 ? `${input.text.slice(0, 50)}…` : input.text || 'Image';
      await createSession({ id: s.id, agentId: agent.id, title, workingDir: s.cwd, reasoning: s.reasoning });
      s.saved = true;
      send({ sessionUpdate: 'session_info_update', title });
    }
    // Also what was changed in caretaker since the last message.
    await refreshOptions(s);
    const supervised = await wakeSupervisor(s);
    const { meta, messages: history } = await readSession(agent.id, s.id);
    const scope = sessionRunScope(meta, s.cwd);

    const rules = JSON.stringify([provider.type, agent.confirmTools]);
    if (s.gate?.rules !== rules)
      s.gate = { rules, state: new ConfirmGateState(provider.type, agent.confirmTools) };
    const gate = s.gate.state;

    // `set_workspace`'s "own directory" is, here, the editor's project.
    const liveAgent = { ...agent, workingDir: s.cwd };
    const userMsg = await chatInputRecord([input], agent, provider, (data, ext) =>
      saveAttachment(s.id, data, ext),
    );
    if (!compactNow) await appendMessage(meta, userMsg);

    /** The compaction under way, for a client that draws them. */
    let compacting: string | null = null;
    const compaction = (status: 'in_progress' | 'failed' | 'cancelled', error?: string) => {
      compacting ??= randomUUID();
      if (drawsCompactions)
        send({ sessionUpdate: 'compaction_update', compactionId: compacting, status, ...(error ? { error } : {}) });
      if (status !== 'in_progress') compacting = null;
    };

    const log = new CallLog([...history, userMsg], provider.type === 'acp');
    const approvals = new Approvals();
    /** The same, until the result is shown, which can be after it is saved. */
    const approved = new Approvals();
    /** Calls already shown, with the diff on the card. */
    const shown = new Map<string, ToolCallContent[] | undefined>();
    const result = await run(
      {
        agent: liveAgent,
        provider,
        tools: await resolveAgentTools(agent, toolRegistry),
        prompt: userMsg.expanded ?? userMsg.content,
        typedPrompt: userMsg.content,
        history,
        signal,
        workingDir: scope.workingDir,
        agentDir: agent.workingDir,
        memoryProjectId: scope.memoryProjectId,
        sessionId: s.id,
        promptAttachments: userMsg.attachments,
        reasoning: meta.reasoning,
        acp: { supervised },
        compact: compactNow,
      },
      {
        onCompaction: (state) => {
          if (state.state === 'nothing') return say(NOTHING);
          if (state.state === 'started') {
            compaction('in_progress');
            if (!drawsCompactions)
              send({
                sessionUpdate: 'agent_thought_chunk',
                content: { type: 'text', text: 'Compacting the conversation…\n\n' },
              });
            return;
          }
          compaction('failed', state.error);
          if (compactNow && !drawsCompactions) say(`The conversation could not be compacted: ${state.error}`);
        },
        onChunk: (text) =>
          send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }),
        onThinking: (text) =>
          send({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } }),
        onToolCall: (id, name, args) => {
          log.call(id, name, args);
          const fields = toolCallFields(id, name, args, scope.workingDir, true);
          // An external agent may announce a call again once it knows its input.
          const sessionUpdate = shown.has(id) ? 'tool_call_update' : 'tool_call';
          shown.set(id, fields.content);
          send({ sessionUpdate, status: 'in_progress', ...fields });
        },
        onToolResult: (id, content) =>
          send(toolResultUpdate(id, content, shown.get(id), approved.take(id))),
        confirmTool: async (id, name, args, subAgents): Promise<ConfirmDecision> => {
          if (signal.aborted) return 'reject';
          // Every call of a sub-agent passes here, and only here.
          const call = subAgents?.length
            ? log.subAgentCall(name, args)
            : log.pending(id, name, args);
          if (!gate.needsAsk(name, subAgents)) return 'once';
          // Its yes counts for this call only; anything else is asked as ever.
          const ruling = await review({
            run: { kind: 'editor' },
            on: s.supervised,
            agent,
            provider,
            log,
            call,
            workingDir: scope.workingDir,
            signal,
          });
          if (signal.aborted) return 'reject';
          if (ruling?.decision === 'allow') {
            const on = log.shownAs(id, call);
            for (const a of [approvals, approved]) a.add(on, { tool: name, reason: ruling.reason });
            return 'once';
          }
          const fields = toolCallFields(id, name, args, scope.workingDir, true);
          const content = fields.content ?? [];
          const request: RequestPermissionRequest = {
            sessionId: s.id,
            toolCall: {
              status: 'pending',
              ...fields,
              ...(ruling ? { content: [doubtContent(ruling), ...content] } : {}),
            },
            options: [
              { optionId: 'once', name: 'Allow', kind: 'allow_once' },
              {
                optionId: 'always',
                name: `Always allow ${name} in this conversation`,
                kind: 'allow_always',
              },
              { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
            ],
          };
          const { outcome } = await client.request('session/request_permission', request);
          const chosen = outcome.outcome === 'selected' ? outcome.optionId : 'reject';
          const decision: ConfirmDecision =
            chosen === 'once' || chosen === 'always' ? chosen : 'reject';
          if (decision === 'reject') call.refused = true;
          gate.remember(name, decision);
          // The doubt has been read: the card goes back to what it showed.
          if (decision !== 'reject' || ruling)
            send({
              sessionUpdate: 'tool_call_update',
              toolCallId: id,
              status: 'in_progress',
              ...(ruling ? { content } : {}),
            });
          return decision;
        },
        onMessage: async (msg) => {
          await appendMessage(meta, approvals.mark(msg));
          if (msg.compaction) {
            if (drawsCompactions) send(compactionUpdate(compacting ?? msg.id, msg.content));
            else if (compactNow)
              say(`Conversation compacted: from ${msg.compaction.before} to about ${msg.compaction.after} tokens.`);
            compacting = null;
          }
          const usage = msg.role !== 'tool' && (await computeContextUsage([msg], agent.model, provider));
          if (usage && usage.contextWindow) {
            send({
              sessionUpdate: 'usage_update',
              used: usage.lastTokens,
              size: usage.contextWindow,
            });
          }
        },
      },
    );
    if (compacting) compaction('cancelled');
    const stopReason =
      result.stop === 'aborted'
        ? 'cancelled'
        : result.stop === 'max_turns'
          ? 'max_turn_requests'
          : 'end_turn';
    return { stopReason };
  };

  return acpAgent({ name: 'caretaker' })
    .onRequest('initialize', ({ params }) => {
      drawsCompactions = !!params.clientCapabilities?.session?.compaction;
      drawsTerminals = params.clientCapabilities?._meta?.terminal_output === true;
      setupInTerminal =
        params.clientCapabilities?.auth?.terminal === true &&
        (params.clientInfo?.name === 'zed' || !hasBrowser);
      return {
        protocolVersion: PROTOCOL_VERSION,
        agentInfo: { name: 'caretaker', title: 'Caretaker', version: cliVersion() },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, embeddedContext: true },
          sessionCapabilities: { list: {} },
        },
        authMethods: [
          setupInTerminal ? { ...SETUP_METHOD, type: 'terminal', args: ['--setup'] } : SETUP_METHOD,
        ],
      };
    })
    .onRequest('authenticate', async ({ params, signal }) => {
      if (params.methodId !== SETUP_METHOD.id)
        throw RequestError.invalidParams(undefined, `unknown method "${params.methodId}"`);
      // Some clients call this at every start, so nothing opens unless it is needed.
      if (await firstUsableAgent()) return {};
      if (setupInTerminal) throw needsSetup();
      // Asked again, with the page closed or lost: start over.
      settingUp?.abort();
      const mine = (settingUp = new AbortController());
      if (!(await setup({ signal: AbortSignal.any([signal, mine.signal]) }))) throw needsSetup();
      return {};
    })
    .onRequest('session/new', async ({ params, client }) => {
      if (!path.isAbsolute(params.cwd))
        throw RequestError.invalidParams(undefined, 'cwd must be an absolute path');
      const usable = await firstUsableAgent();
      if (!usable) throw needsSetup();
      const agent = defaultAgent
        ? (await loadAgents()).find((a) => a.name === defaultAgent)
        : usable;
      if (!agent) refuse(`caretaker has no agent named "${defaultAgent}".`);
      const s: AcpSession = {
        id: randomUUID(),
        cwd: params.cwd,
        agentId: agent.id,
        saved: false,
        running: null,
        gate: null,
        client,
      };
      sessions.set(s.id, s);
      sendCommandsLater(client, s);
      return { sessionId: s.id, configOptions: await configOptions(s) };
    })
    .onRequest('session/load', async ({ params, client }) => {
      if (!path.isAbsolute(params.cwd))
        throw RequestError.invalidParams(undefined, 'cwd must be an absolute path');
      const stored = await findSession(params.sessionId);
      if (!stored) throw RequestError.sessionNotFound(params.sessionId);
      const s: AcpSession = {
        id: stored.meta.id,
        cwd: params.cwd,
        agentId: stored.meta.agentId,
        saved: true,
        running: null,
        gate: null,
        client,
      };
      sessions.get(s.id)?.running?.abort();
      sessions.set(s.id, s);
      const { workingDir } = sessionRunScope(stored.meta, s.cwd);
      const card = cards(workingDir);
      for (const update of replayUpdates(stored.messages, workingDir, drawsCompactions)) {
        await client.notify('session/update', { sessionId: s.id, update: card(update) });
      }
      sendCommandsLater(client, s);
      return { configOptions: await configOptions(s) };
    })
    .onRequest('session/list', async ({ params }) => {
      const wanted = params.cwd ? path.resolve(params.cwd) : null;
      const found: SessionInfo[] = [];
      for (const agent of await loadAgents()) {
        for (const { meta, updatedAt } of await listForAgent(agent.id)) {
          const cwd = await sessionDir(meta, agent);
          if (!cwd || !path.isAbsolute(cwd) || (wanted && path.resolve(cwd) !== wanted)) continue;
          found.push({
            sessionId: meta.id,
            cwd,
            title: meta.title,
            updatedAt: updatedAt.toISOString(),
          });
        }
      }
      found.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
      return { sessions: found };
    })
    .onRequest('session/set_config_option', async ({ params, client }) => {
      const s = get(params.sessionId);
      if (params.configId === ANSWERS_OPTION) {
        if (params.value !== 'ask' && params.value !== 'supervisor')
          throw RequestError.invalidParams(undefined, `unknown value "${params.value}"`);
        s.supervised = params.value === 'supervisor';
        await wakeSupervisor(s);
        return { configOptions: await configOptions(s) };
      }
      if (params.configId === REASONING_OPTION) {
        if (typeof params.value !== 'string')
          throw RequestError.invalidParams(undefined, `unknown value "${params.value}"`);
        const level = params.value === AUTOMATIC ? '' : params.value;
        if (s.saved) await updateSessionReasoning({ agentId: s.agentId, id: s.id }, level);
        else s.reasoning = level;
        return { configOptions: await configOptions(s) };
      }
      if (params.configId !== AGENT_OPTION)
        throw RequestError.invalidParams(undefined, `unknown option "${params.configId}"`);
      if (params.value !== s.agentId) {
        if (s.saved || s.running)
          refuse(
            'The agent cannot be changed once the conversation has started. Open a new thread.',
          );
        const agent = (await loadAgents()).find((a) => a.id === params.value);
        if (!agent) throw RequestError.invalidParams(undefined, `unknown agent "${params.value}"`);
        s.agentId = agent.id;
        sendCommandsLater(client, s);
      }
      return { configOptions: await configOptions(s) };
    })
    .onRequest('session/prompt', async ({ params, client }) => {
      const s = get(params.sessionId);
      if (s.running)
        throw RequestError.invalidRequest(undefined, 'a turn is already running in this session');
      const input = promptToInput(params.prompt);
      if (!input.text && !input.attachments)
        throw RequestError.invalidParams(undefined, 'the prompt is empty');
      const ac = new AbortController();
      s.running = ac;
      try {
        return await prompt(client, s, input, ac.signal);
      } catch (err) {
        // A stopped request fails in whatever way the provider's client does.
        if (ac.signal.aborted) return { stopReason: 'cancelled' };
        if (err instanceof RequestError) throw err;
        refuse(err instanceof Error ? err.message : String(err));
      } finally {
        s.running = null;
      }
    })
    .onNotification('session/cancel', ({ params }) => {
      sessions.get(params.sessionId)?.running?.abort();
    });
}
