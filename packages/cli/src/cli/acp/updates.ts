// What caretaker's side of a conversation looks like in ACP terms: tool calls,
// prompt blocks, and a stored session replayed as updates. Pure, except for
// `toolCallContent`, which reads the file a `write` is about to replace.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  ContentBlock,
  SessionUpdate,
  ToolCallContent,
  ToolKind,
} from '@agentclientprotocol/sdk/unstable';
import type { ChatInput } from '../../harness/message_queue.js';
import type { SupervisorFailure } from '../../harness/supervisor/chat.js';
import type { MessageRecord } from '../../session/types.js';
import type { SupervisedCall } from '../../types.js';

/** Builtin names, and those of Claude Code's own tools (claude-code agents). */
const KINDS: Record<string, ToolKind> = {
  read_file: 'read',
  read_document: 'read',
  read_image: 'read',
  read_attachment: 'read',
  read: 'read',
  glob: 'search',
  grep: 'search',
  write: 'edit',
  edit: 'edit',
  multiedit: 'edit',
  delete: 'delete',
  move: 'move',
  bash: 'execute',
  fetch: 'fetch',
  webfetch: 'fetch',
  websearch: 'fetch',
};

export function toolKind(name: string): ToolKind {
  return KINDS[name.toLowerCase()] ?? 'other';
}

type Args = Record<string, unknown>;
const asArgs = (args: unknown): Args => (args && typeof args === 'object' ? (args as Args) : {});
const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;
const filePath = (a: Args): string | undefined => text(a.path) ?? text(a.file_path) ?? text(a.from);

/** One line for the client's tool card. */
export function toolTitle(name: string, args: unknown): string {
  const a = asArgs(args);
  if (toolKind(name) === 'execute') return text(a.command) ?? name;
  // `mcp__<server id>__<tool>`: the id says nothing to a reader.
  const label = /^mcp__.+?__(.+)$/.exec(name)?.[1] ?? name;
  const subject = filePath(a) ?? text(a.pattern) ?? text(a.url) ?? text(a.name);
  return subject ? `${label} ${subject}` : label;
}

/** The change a file tool makes, as the diffs a client can draw. `live` is
 *  false for a replayed call: the file on disk is no longer the one it replaced. */
export function toolCallContent(
  name: string,
  args: unknown,
  cwd: string,
  live: boolean,
): ToolCallContent[] {
  const a = asArgs(args);
  const file = filePath(a);
  if (!file || toolKind(name) !== 'edit') return [];
  const abs = path.resolve(cwd, file);
  const diff = (oldText: string | null, newText: string): ToolCallContent => ({
    type: 'diff',
    path: abs,
    oldText,
    newText,
  });
  const replacement = (e: Args): ToolCallContent[] => {
    const before = e.oldString ?? e.old_string;
    const after = e.newString ?? e.new_string;
    return typeof before === 'string' && typeof after === 'string' ? [diff(before, after)] : [];
  };
  if (Array.isArray(a.edits)) return a.edits.flatMap((e) => replacement(asArgs(e)));
  if (typeof a.content !== 'string') return replacement(a);
  let before: string | null = null;
  if (live) {
    try {
      before = readFileSync(abs, 'utf8');
    } catch {
      // A new file, or one the tool will refuse.
    }
  }
  return [diff(before, a.content)];
}

/** Everything about a call but its status and result. */
export function toolCallFields(
  id: string,
  name: string,
  args: unknown,
  cwd: string,
  live: boolean,
) {
  const file = filePath(asArgs(args));
  const content = toolCallContent(name, args, cwd, live);
  return {
    toolCallId: id,
    title: toolTitle(name, args),
    kind: toolKind(name),
    rawInput: args,
    ...(content.length > 0 ? { content } : {}),
    ...(file ? { locations: [{ path: path.resolve(cwd, file) }] } : {}),
  };
}

/** Clients draw text as Markdown; what a tool prints is not. */
function verbatim(value: string): string {
  const longest = Math.max(2, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${value}\n${fence}`;
}

const textContent = (value: string): ToolCallContent => ({
  type: 'content',
  content: { type: 'text', text: value },
});

/** A supervisor's words on one line: they may quote what the agent wrote. */
const oneLine = (value: string): string => value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const plain = (value: string): string => value.replace(/[\\`*_[\]<>#|~]/g, '\\$&');
const approvalText = (a: SupervisedCall): string =>
  `The supervisor approved ${oneLine(a.tool)}: ${oneLine(a.reason) || 'no reason given'}`;

/** Where an update carries its approvals, for `terminalCards`. */
const SUPERVISED = 'caretaker_supervised';

const NO_VERDICT: Record<SupervisorFailure, string> = {
  tool: 'The supervisor tried to use a tool instead of answering.',
  timeout: 'The supervisor did not answer in time.',
  unreadable: "The supervisor's answer could not be read.",
  'too-long': 'The request is too long for the supervisor to see it whole. Read it to the end.',
  error: 'The supervisor could not be reached.',
  unavailable:
    "The supervisor has no model to use: choose an agent that supervises in caretaker's settings.",
  'no-args': 'The agent did not say exactly what it wants to do, so the supervisor cannot judge.',
};

/** Why a call the supervisor saw is asked to the user all the same. */
export const doubtContent = (r: { reason: string; failed?: SupervisorFailure }): ToolCallContent =>
  textContent(
    r.failed
      ? NO_VERDICT[r.failed]
      : `The supervisor leaves it to you: ${plain(oneLine(r.reason)) || 'no reason given'}`,
  );

/** The end of a call. Tools report a failure as text that starts with `Error`.
 *  `content` replaces what the card showed, so a finished edit keeps its diff
 *  (`shown`) and leaves the result out of it. */
export function toolResultUpdate(
  id: string,
  result: string,
  shown: ToolCallContent[] | undefined,
  supervised: SupervisedCall[] = [],
): SessionUpdate {
  const failed = /^Error\b/.test(result);
  const approvals = supervised.map((a) => textContent(plain(approvalText(a))));
  const kept = shown && !failed;
  return {
    sessionUpdate: 'tool_call_update',
    toolCallId: id,
    status: failed ? 'failed' : 'completed',
    rawOutput: result,
    ...(kept && approvals.length === 0
      ? {}
      : { content: [...(kept ? shown : [textContent(verbatim(result))]), ...approvals] }),
    ...(supervised.length > 0 ? { _meta: { [SUPERVISED]: supervised } } : {}),
  };
}

/** Commands as terminals, for a client that says it draws them
 *  (`_meta.terminal_output`, an extension of Zed's that Claude's and Codex's
 *  ACP servers use too). Zed's card for a command shows no other content, so
 *  the supervisor's approval is a dim last line of the terminal. */
export function terminalCards(cwd: string): (u: SessionUpdate) => SessionUpdate {
  const commands = new Set<string>();
  return (u) => {
    if (u.sessionUpdate === 'tool_call' && u.kind === 'execute') {
      commands.add(u.toolCallId);
      return {
        ...u,
        content: [{ type: 'terminal', terminalId: u.toolCallId }],
        _meta: { terminal_info: { terminal_id: u.toolCallId, cwd } },
      };
    }
    if (u.sessionUpdate !== 'tool_call_update' || !commands.has(u.toolCallId)) return u;
    if (typeof u.rawOutput !== 'string')
      return u.content ? { ...u, content: [{ type: 'terminal', terminalId: u.toolCallId }] } : u;
    const { content: _content, ...rest } = u;
    // Our `bash` puts the exit code on a first line of its own.
    const exit = /^\[exit (\d+)\]\n/.exec(u.rawOutput);
    const failed = u.status === 'failed' ? 1 : 0;
    const output = exit ? u.rawOutput.slice(exit[0].length) : u.rawOutput;
    const approvals = (u._meta?.[SUPERVISED] ?? []) as SupervisedCall[];
    const notes = approvals.map((a) => `\x1b[2m${approvalText(a)}\x1b[0m\n`).join('');
    return {
      ...rest,
      _meta: {
        terminal_output: {
          terminal_id: u.toolCallId,
          data: notes && output && !output.endsWith('\n') ? `${output}\n${notes}` : output + notes,
        },
        terminal_exit: { terminal_id: u.toolCallId, exit_code: exit ? Number(exit[1]) : failed },
      },
    };
  };
}

/** An editor's prompt as a chat message. Files the user mentions arrive as
 *  links (the agent opens them with its own tools) or with their text. */
export function promptToInput(blocks: ContentBlock[]): ChatInput {
  let out = '';
  const context: string[] = [];
  const attachments: NonNullable<ChatInput['attachments']> = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'text':
        out += b.text;
        break;
      case 'resource_link':
        out += `[${b.name}](${b.uri})`;
        break;
      case 'resource':
        if ('text' in b.resource) {
          out += b.resource.uri;
          context.push(`<context uri="${b.resource.uri}">\n${b.resource.text}\n</context>`);
        }
        break;
      case 'image':
        attachments.push({
          name: `image.${b.mimeType.split('/')[1]?.replace(/\W.*$/, '') || 'png'}`,
          mime: b.mimeType,
          base64: b.data,
        });
        break;
    }
  }
  return {
    text: [out.trim(), ...context].filter(Boolean).join('\n\n'),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

/** A finished compaction; `note` is empty when only old results were left out. */
export const compactionUpdate = (compactionId: string, note: string): SessionUpdate => ({
  sessionUpdate: 'compaction_update',
  compactionId,
  status: 'completed',
  ...(note ? { summary: [{ type: 'text', text: note }] } : {}),
});

/** A stored conversation, as the updates that draw it again. `compactions`: the
 *  client knows how to draw them. */
export function replayUpdates(messages: MessageRecord[], cwd: string, compactions = false): SessionUpdate[] {
  const out: SessionUpdate[] = [];
  const diffs = new Map<string, ToolCallContent[]>();
  const say = (
    sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk',
    value: string,
  ) => {
    if (value) out.push({ sessionUpdate, content: { type: 'text', text: value } });
  };
  for (const m of messages) {
    if (m.role === 'compaction') {
      if (compactions) out.push(compactionUpdate(m.id, m.content));
    } else if (m.role === 'user') say('user_message_chunk', m.content);
    else if (m.role === 'tool') {
      if (m.toolCallId)
        out.push(toolResultUpdate(m.toolCallId, m.content, diffs.get(m.toolCallId), m.supervised));
    } else if (!m.parts) say('agent_message_chunk', m.content);
    else {
      for (const p of m.parts) {
        if (p.type === 'text') say('agent_message_chunk', p.text);
        else if (p.type === 'thinking') say('agent_thought_chunk', p.text);
        else {
          const fields = toolCallFields(p.id, p.name, p.args, cwd, false);
          if (fields.content) diffs.set(p.id, fields.content);
          out.push({ sessionUpdate: 'tool_call', status: 'pending', ...fields });
        }
      }
    }
  }
  return out;
}
