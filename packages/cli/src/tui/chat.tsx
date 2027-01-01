import { randomUUID } from 'node:crypto';
import { useEffect, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import SelectInput from 'ink-select-input';
import TextInput from 'ink-text-input';
import { run, type CompactionState, type ConfirmDecision } from '../harness/loop.js';
import { ConfirmGateState } from '../harness/confirm_gate.js';
import { MessageQueue, chatInputRecord, queuedTaker, type ChatInput } from '../harness/message_queue.js';
import { onAcpCommands } from '../harness/acp_commands.js';
import { tools as toolRegistry } from '../harness/tools/instance.js';
import { resolveAgentTools } from '../harness/tools/index.js';
import { parseSlashInvocation } from '../commands/loader.js';
import { compactionStatus, type CompactionStatus } from '../harness/compaction.js';
import { compactRequest, expandSlashInput, filterSlashEntries, listSlashEntries, withCompact } from '../commands/slash.js';
import {
  appendMessage,
  createSession,
  readSession,
  saveAttachment,
  updateTitle,
} from '../session/store.js';
import { sessionDir } from '../session/folders.js';
import { generateTitle } from '../harness/title.js';
import { computeContextUsage, type ContextUsage } from '../session/context_usage.js';
import type { AssistantPart, MessageRecord, SessionMetaRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig, SlashEntry } from '../types.js';

/** Rows of the `/` menu shown at once. */
const SLASH_ROWS = 8;

type ChatMode = 'loading' | 'input' | 'running' | 'error';

export default function ChatScreen({
  agent,
  provider,
  initialSession,
  onBack,
}: {
  agent: AgentConfig;
  provider: ProviderConfig;
  /** Existing session to resume; null/undefined = new chat (created on first prompt submit). */
  initialSession?: SessionMetaRecord | null;
  onBack: () => void;
}) {
  const [mode, setMode] = useState<ChatMode>(initialSession ? 'loading' : 'input');
  const [session, setSession] = useState<SessionMetaRecord | null>(initialSession ?? null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [prompt, setPrompt] = useState('');
  const [liveText, setLiveText] = useState('');
  const [liveThinking, setLiveThinking] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const titleAbortRef = useRef<AbortController | null>(null);
  const titlePendingRef = useRef(false);
  // Confirm-gate state: native/claude-code agents prompt only for
  // agent.confirmTools names; ACP agents prompt on every permission request
  // the agent raises. "always" is remembered in-memory only.
  const confirmGateRef = useRef(new ConfirmGateState(provider.type, agent.confirmTools));
  // Messages typed while the agent works; `queued` is what the screen shows of it.
  const queueRef = useRef(new MessageQueue(provider));
  const [queued, setQueued] = useState<ChatInput[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<{
    id: string;
    name: string;
    args: unknown;
    resolve: (d: ConfirmDecision) => void;
  } | null>(null);

  // The `/` menu: open while the input is only `/` and the start of a name.
  const [slashEntries, setSlashEntries] = useState<SlashEntry[]>([]);
  const [slashRow, setSlashRow] = useState({ prompt: '', index: 0 });
  const [slashClosed, setSlashClosed] = useState<string | null>(null);
  // Remounts the input, the only way to move its cursor to the end.
  const [inputKey, setInputKey] = useState(0);
  const query = mode === 'input' ? /^\/(\S*)$/.exec(prompt)?.[1] : undefined;
  const slashMatches = query === undefined ? [] : filterSlashEntries(slashEntries, query);
  const slashOpen = slashMatches.length > 0 && slashClosed !== prompt;
  const slashIndex = slashRow.prompt === prompt ? slashRow.index : 0;

  const dropQueued = (batch: ChatInput[]) => setQueued((prev) => prev.filter((m) => !batch.includes(m)));
  /** Queued messages that will not be sent go back in front of what is being typed. */
  const returnQueued = () => {
    const back = queueRef.current.drain();
    if (back.length === 0) return;
    dropQueued(back);
    setPrompt((p) => [...back.map((m) => m.text), p].filter(Boolean).join(' '));
    setInputKey((k) => k + 1);
  };

  const pickSlash = () => {
    setPrompt(`/${slashMatches[slashIndex].name} `);
    setInputKey((k) => k + 1);
  };

  useEffect(() => {
    const load = () => void listSlashEntries(agent, provider).then((e) => setSlashEntries(withCompact(e, provider)));
    load();
    return onAcpCommands((agentId) => {
      if (agentId === agent.id) load();
    });
  }, [agent, provider]);

  useEffect(() => {
    if (!initialSession) return;
    void readSession(initialSession.agentId, initialSession.id)
      .then((s) => {
        setSession(s.meta);
        setMessages(s.messages);
        setMode('input');
      })
      .catch((err) => {
        setError(`Failed to load session: ${err instanceof Error ? err.message : String(err)}`);
        setMode('error');
      });
  }, [initialSession]);

  useEffect(() => {
    return () => {
      titleAbortRef.current?.abort();
      titleAbortRef.current = null;
    };
  }, []);

  useInput((_input, key) => {
    if (slashOpen) {
      const step = key.downArrow ? 1 : key.upArrow ? -1 : 0;
      if (step) {
        const index = (slashIndex + step + slashMatches.length) % slashMatches.length;
        setSlashRow({ prompt, index });
        return;
      }
      if (key.tab) return pickSlash();
      if (key.escape) return setSlashClosed(prompt);
    }
    // ↑ on an empty line takes back the last queued message, to edit or drop it.
    const last = queued[queued.length - 1];
    if (key.upArrow && mode === 'running' && !pendingConfirm && !prompt && last) {
      if (!queueRef.current.remove(last.id!)) return;
      dropQueued([last]);
      setPrompt(last.text);
      setInputKey((k) => k + 1);
      return;
    }
    if (!key.escape) return;
    if (pendingConfirm) {
      // Esc during a confirm prompt → reject this call without aborting
      // the run; the model may recover or stop on its own.
      pendingConfirm.resolve('reject');
      setPendingConfirm(null);
      return;
    }
    if (mode === 'running') {
      returnQueued();
      abortRef.current?.abort();
    } else {
      // input / loading / error → leave the chat
      onBack();
    }
  });

  /** False, with an inline error, for `/name` that nothing answers to. Checked
   *  before any persistence, so a typo doesn't spawn an empty session or pollute
   *  history. A path, or a command meant for an external agent (claude-code,
   *  ACP), is sent as typed. */
  const accepts = async (input: string): Promise<boolean> => {
    const slash = parseSlashInvocation(input);
    const external = provider.type === 'claude-code' || provider.type === 'acp';
    try {
      const expanded = await expandSlashInput(input, agent, provider);
      if (expanded !== null || !slash || external || slash.name.includes('/')) return true;
      const active = (agent.plugins ?? []).join(', ') || '(none)';
      setError(`Unknown command: /${slash.name}  ·  active plugins: ${active}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    return false;
  };

  const onCompaction = (state: CompactionState) => {
    setCompacting(state.state === 'started');
    if (state.state === 'nothing') setNotice('Nothing to compact: this conversation is still short.');
    if (state.state === 'failed')
      setNotice(
        `The conversation could not be compacted: ${state.error}${state.stopped ? '. It will not be tried again by itself here; /compact does it.' : ''}`,
      );
  };

  const submit = async (text: string) => {
    setNotice(null);
    const focus = compactRequest(text, slashEntries);
    if (focus !== null && runningRef.current) return setNotice('/compact works when the agent has finished.');
    if (focus !== null && !session) return onCompaction({ state: 'nothing' });
    if (focus === null && !(await accepts(text))) return;
    const input: ChatInput = { id: randomUUID(), text };
    if (runningRef.current) {
      setError(null);
      queueRef.current.add(input);
      setQueued((prev) => [...prev, input]);
      return;
    }
    runningRef.current = true;
    setMode('running');
    setError(null);
    let target = session;
    // Kept here as well: the state of this closure is the one before the first turn.
    let history = messages;
    try {
      let batch = [input];
      let first = focus !== null;
      while (batch.length > 0) {
        const ac = new AbortController();
        abortRef.current = ac;
        dropQueued(batch);
        try {
          if (first) history = await compact(focus ?? '', target!, history, ac);
          else [target, history] = await runTurn(batch, target, history, ac);
        } catch (err) {
          // What was queued after esc is still to be sent.
          if (!ac.signal.aborted || queueRef.current.size === 0) throw err;
          if (target) history = (await readSession(target.agentId, target.id)).messages;
        }
        first = false;
        batch = queueRef.current.take(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err)); // keep transcript visible
      returnQueued();
    } finally {
      runningRef.current = false;
      abortRef.current = null;
      setCompacting(false);
      setMode('input');
    }
  };

  /** Only compacts the conversation. Returns its history. */
  const compact = async (
    focus: string,
    target: SessionMetaRecord,
    priorMessages: MessageRecord[],
    ac: AbortController,
  ): Promise<MessageRecord[]> => {
    const history = [...priorMessages];
    await run(
      {
        agent,
        provider,
        tools: await resolveAgentTools(agent, toolRegistry),
        prompt: '',
        history: priorMessages,
        signal: ac.signal,
        workingDir: (await sessionDir(target, agent)) || undefined,
        sessionId: target.id,
        compact: { focus },
      },
      {
        onCompaction,
        onMessage: async (msg) => {
          await appendMessage(target, msg);
          history.push(msg);
          setMessages((prev) => [...prev, msg]);
        },
      },
    );
    return history;
  };

  /** One run of the harness. Returns the session it ran in and its history. */
  const runTurn = async (
    batch: ChatInput[],
    session: SessionMetaRecord | null,
    priorMessages: MessageRecord[],
    ac: AbortController,
  ): Promise<[SessionMetaRecord, MessageRecord[]]> => {
    setLiveText('');
    setLiveThinking('');

    // Create the session on the first prompt of a new chat.
    let target = session;
    if (!target) {
      const input = batch[0].text;
      target = await createSession({
        agentId: agent.id,
        title: input.length > 50 ? `${input.slice(0, 50)}…` : input,
        workingDir: agent.workingDir || process.cwd(),
      });
      setSession(target);
      titlePendingRef.current = true;
    }
    const sessionId = target.id;
    const history = [...priorMessages];
    const persist = async (msg: MessageRecord) => {
      await appendMessage(target!, msg);
      history.push(msg);
      setMessages((prev) => [...prev, msg]);
    };
    const prepare = (inputs: ChatInput[]) =>
      chatInputRecord(inputs, agent, provider, (data, ext) => saveAttachment(sessionId, data, ext));

    // Persist the user message immediately, before running the loop.
    const userMsg = await prepare(batch);
    await persist(userMsg);

    const result = await run(
      {
        agent,
        provider,
        tools: await resolveAgentTools(agent, toolRegistry),
        prompt: userMsg.expanded ?? userMsg.content,
        typedPrompt: userMsg.content,
        history: priorMessages,
        signal: ac.signal,
        workingDir: (await sessionDir(target, agent)) || undefined,
        sessionId,
        takeQueued: queuedTaker(queueRef.current, prepare, dropQueued),
      },
      {
        onChunk: (s) => setLiveText((prev) => prev + s),
        onThinking: (s) => setLiveThinking((prev) => prev + s),
        onCompaction,
        confirmTool: (id, name, args, subAgents) =>
          new Promise<ConfirmDecision>((resolve) => {
            if (!confirmGateRef.current.needsAsk(name, subAgents)) {
              resolve('once');
              return;
            }
            setPendingConfirm({ id, name, args, resolve });
          }),
        onMessage: async (msg) => {
          if (msg.compaction) setCompacting(false);
          if (msg.role === 'assistant') {
            setLiveText('');
            setLiveThinking('');
          }
          await persist(msg);
        },
      },
    );

    // Title generation: best-effort, after the first successful turn of a
    // freshly-created session. Fire-and-forget — failure leaves the
    // truncation-fallback title in place.
    if (titlePendingRef.current && result.stop !== 'aborted' && target) {
      titlePendingRef.current = false;
      const sessionForTitle = target;
      const titleAc = new AbortController();
      titleAbortRef.current = titleAc;
      void (async () => {
        const title = await generateTitle({
          agent,
          provider,
          firstUserPrompt: userMsg.content,
          firstAssistantText: result.text,
          signal: titleAc.signal,
        });
        if (titleAc.signal.aborted) return;
        if (!title) return;
        try {
          const updated = await updateTitle(sessionForTitle, title);
          setSession(updated);
        } catch {
          /* keep fallback title silently */
        } finally {
          if (titleAbortRef.current === titleAc) titleAbortRef.current = null;
        }
      })();
    }
    return [target, history];
  };

  if (mode === 'loading') {
    return <Text dimColor>loading session…</Text>;
  }

  if (mode === 'error' && !session) {
    return (
      <Box flexDirection="column">
        <Text color="red">{error}</Text>
        <Box marginTop={1}>
          <SelectInput items={[{ label: '← Back', value: 'back' }]} onSelect={onBack} />
        </Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Box marginBottom={1}>
        <Text bold>{session?.title ?? 'New chat'}</Text>
        <Text dimColor>
          {' '}
          · {agent.name} · {agent.model} via {provider.name}
        </Text>
      </Box>

      {messages.map((m) => (
        <MessageView key={m.id} msg={m} />
      ))}

      {(liveThinking || liveText) && (
        <Box flexDirection="column">
          {liveThinking && <Text dimColor>· {liveThinking}</Text>}
          {liveText && <Text>{liveText}</Text>}
        </Box>
      )}

      {error && (
        <Box marginTop={1}>
          <Text color="red">error: {error}</Text>
        </Box>
      )}

      {notice && (
        <Box marginTop={1}>
          <Text color="yellow">{notice}</Text>
        </Box>
      )}

      {mode === 'running' && !pendingConfirm && (
        <Box marginTop={1}>
          <Text dimColor>{compacting ? '(compacting the conversation… esc to abort)' : '(running… esc to abort)'}</Text>
        </Box>
      )}

      {queued.map((m) => (
        <Text key={m.id} dimColor wrap="truncate-end">
          {`  queued › ${m.text}`}
        </Text>
      ))}

      {(mode === 'input' || (mode === 'running' && !pendingConfirm)) && (
        <Box flexDirection="column" marginTop={1}>
          <Box>
            <Text color="cyan">› </Text>
            <TextInput
              key={inputKey}
              value={prompt}
              onChange={setPrompt}
              onSubmit={() => {
                // Enter on a name already typed in full sends it.
                if (slashOpen && slashMatches[slashIndex].name !== query) return pickSlash();
                const p = prompt.trim();
                if (!p) return;
                setPrompt('');
                void submit(p);
              }}
              placeholder={
                mode === 'running'
                  ? `(enter to queue a message${queued.length > 0 ? ', ↑ to take the last one back' : ''})`
                  : '(message — enter to send, / for commands and skills, esc to leave)'
              }
            />
          </Box>
          {slashOpen && <SlashMenu entries={slashMatches} index={slashIndex} />}
        </Box>
      )}

      {mode === 'running' && pendingConfirm && (
        <Box
          flexDirection="column"
          marginTop={1}
          borderStyle="round"
          borderColor="yellow"
          paddingX={1}
        >
          <Text color="yellow" bold>
            confirm tool call
          </Text>
          <Text>
            <Text bold>{pendingConfirm.name}</Text>
            <Text dimColor>{`(${JSON.stringify(pendingConfirm.args).slice(0, 200)})`}</Text>
          </Text>
          <Box marginTop={1}>
            <SelectInput
              items={[
                { label: 'Run once', value: 'once' },
                { label: 'Always (this session)', value: 'always' },
                { label: 'Reject', value: 'reject' },
              ]}
              onSelect={(item) => {
                const decision = item.value as ConfirmDecision;
                confirmGateRef.current.remember(pendingConfirm.name, decision);
                pendingConfirm.resolve(decision);
                setPendingConfirm(null);
              }}
            />
          </Box>
        </Box>
      )}

      <ContextBar messages={messages} agent={agent} provider={provider} />
    </Box>
  );
}

function SlashMenu({ entries, index }: { entries: SlashEntry[]; index: number }) {
  // A window of rows that keeps the highlighted one in view.
  const first = Math.max(0, index - SLASH_ROWS + 1);
  return (
    <Box flexDirection="column" marginLeft={2}>
      {entries.slice(first, first + SLASH_ROWS).map((e, i) => (
        <Text key={e.name} color={first + i === index ? 'cyan' : undefined} wrap="truncate-end">
          {`${first + i === index ? '❯' : ' '} /${e.name}${e.argumentHint ? ` ${e.argumentHint}` : ''}`}
          <Text dimColor>{`  ${e.kind} · ${e.source}${e.description ? `  ${e.description.replace(/\s+/g, ' ')}` : ''}`}</Text>
        </Text>
      ))}
      <Text dimColor>
        {`  ${entries.length > SLASH_ROWS ? `${index + 1}/${entries.length} · ` : ''}↑↓ choose · tab or enter complete · esc close`}
      </Text>
    </Box>
  );
}

function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return k < 10 ? `${k.toFixed(1)}k` : `${Math.round(k)}k`;
}

/** When the conversation is compacted, or why it is not. */
function compactionLabel(status: CompactionStatus | null): { text: string; warn?: boolean } {
  if (!status || status.mode === 'agent') return { text: '' };
  if (status.mode === 'off') return { text: '  ·  compaction off' };
  if (status.at === null) return { text: '  ·  compaction disabled: the window of this model is not known', warn: true };
  return { text: `  ·  compacts at ${status.mode === 'percent' ? `${status.value}%` : formatTokens(status.at)}` };
}

function ContextBar({ messages, agent, provider }: { messages: MessageRecord[]; agent: AgentConfig; provider: ProviderConfig }) {
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const [status, setStatus] = useState<CompactionStatus | null>(null);
  useEffect(() => {
    let current = true;
    void computeContextUsage(messages, agent.model, provider).then(async (u) => {
      const s = u && (await compactionStatus(agent, provider, u.contextWindow));
      if (!current) return;
      setUsage(u);
      setStatus(s);
    });
    return () => {
      current = false;
    };
  }, [messages, agent, provider]);
  if (!usage) return null;
  const { lastTokens, contextWindow, percent } = usage;
  const label = compactionLabel(status);
  const compaction = (
    <Text color={label.warn ? 'yellow' : undefined} dimColor={!label.warn}>
      {label.text}
    </Text>
  );
  if (contextWindow === null || percent === null) {
    return (
      <Box marginTop={1}>
        <Text dimColor>{`ctx ${formatTokens(lastTokens)}`}</Text>
        {compaction}
      </Box>
    );
  }
  const width = 12;
  const filled = Math.min(width, Math.max(0, Math.round((percent / 100) * width)));
  const bar = `${'▓'.repeat(filled)}${'░'.repeat(width - filled)}`;
  const color = percent >= 85 ? 'red' : percent >= 60 ? 'yellow' : undefined;
  const dim = color === undefined;
  return (
    <Box marginTop={1}>
      <Text color={color} dimColor={dim}>
        {`ctx ${bar} ${percent}%  ·  ${formatTokens(lastTokens)} / ${formatTokens(contextWindow)}`}
      </Text>
      {compaction}
    </Box>
  );
}

function MessageView({ msg }: { msg: MessageRecord }) {
  if (msg.role === 'user') {
    return (
      <Box>
        <Text color="cyan">› </Text>
        <Text>{msg.content}</Text>
      </Box>
    );
  }
  if (msg.role === 'assistant') {
    return (
      <Box flexDirection="column">
        {Array.isArray(msg.parts) && msg.parts.length > 0 ? (
          msg.parts.map((p, i) => <PartView key={i} part={p} />)
        ) : msg.content ? (
          <Text>{msg.content}</Text>
        ) : null}
        {msg.usage && (
          <Text dimColor>
            {`  [${msg.model ? `${msg.model} · ` : ''}usage: in=${msg.usage.input} out=${msg.usage.output}${
              msg.usage.cacheRead ? ` cR=${msg.usage.cacheRead}` : ''
            }${msg.usage.reasoning ? ` r=${msg.usage.reasoning}` : ''}]`}
          </Text>
        )}
      </Box>
    );
  }
  if (msg.compaction) {
    const { before, after } = msg.compaction;
    return <Text dimColor>{`  ── conversation compacted: ${formatTokens(before)} → ${formatTokens(after)} tokens ──`}</Text>;
  }
  // role === "tool"
  return (
    <Box flexDirection="column">
      <Text dimColor>{`  ← ${msg.content.slice(0, 200)}`}</Text>
      {msg.attachments && msg.attachments.map((att, i) => (
        <Text key={i} color="yellow">{`    [allegato immagine: ${att.mime} (ID: ${att.id})]`}</Text>
      ))}
    </Box>
  );
}

function PartView({ part }: { part: AssistantPart }) {
  switch (part.type) {
    case 'text':
      return <Text>{part.text}</Text>;
    case 'thinking':
      return part.text.trim().length > 0 ? <Text dimColor>· {part.text}</Text> : null;
    case 'tool_use':
      return (
        <Text color="yellow">{`  → ${part.name}(${JSON.stringify(part.args).slice(0, 120)})`}</Text>
      );
  }
}
