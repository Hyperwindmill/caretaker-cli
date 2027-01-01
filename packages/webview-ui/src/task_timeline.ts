// Task thread → chat items. Legacy messages (heartbeat, heartbeat_live,
// tool_call) keep their compact rendering; `cycle` messages become cards that
// open the cycle's session. Pure TypeScript, shared by the task log and tests.

import { serverText, type Coded } from './server_text.js';
import type { ChatItem, CycleItem } from './chat_state.js';
import i18n from './i18n/index.js';

export interface TaskMessage {
  id: number;
  taskId: string;
  role: 'user' | 'assistant' | 'tool';
  messageType: 'chat' | 'heartbeat' | 'heartbeat_live' | 'system' | 'block' | 'tool_call' | 'yield' | 'review' | 'plan' | 'cycle';
  content: string;
  toolCallId?: string | null;
  agentLabel?: string | null;
  /** `cycle` messages only. */
  sessionId?: string | null;
  sessionAgentId?: string | null;
  cycleRole?: 'developer' | 'planner' | 'reviewer' | null;
  cycleOutcome?: string | null;
  /** What `content` is translated by. */
  code?: string | null;
  params?: Record<string, string | number> | null;
  /** What a chat that coordinates passed on: its agent's note, and the user's words. */
  note?: string | null;
  ownText?: string | null;
  createdAt: string;
}

// Adapt stored TaskMessages to the shared ChatItem shape so the task thread
// reuses the normal chat renderer (MessageList) instead of bespoke inline JSX.
export function cycleRoleLabel(role: CycleItem['role']): string {
  return i18n.t(`cycle.role.${role}`);
}

export function cycleOutcomeLabel(outcome: string): string {
  // An outcome this version does not know is shown as it is.
  return i18n.t(`cycle.outcome.${outcome}` as 'cycle.outcome.failed', { defaultValue: outcome });
}

/** A task keeps why it is blocked as text alone. Most reasons are the output of
 *  a program; these are caretaker's own. */
export function blockedReasonText(reason: string): string {
  const rounds = /\((\d+)\)/.exec(reason)?.[1] ?? '';
  const count = /refused (\d+) calls/.exec(reason)?.[1] ?? '';
  const known: Coded[] = [
    { code: 'task.reviewFailed' },
    { code: 'task.reviewExhausted', params: { rounds } },
    { code: 'task.supervisorStopped', params: { count } },
  ];
  return known.reduce(serverText, reason);
}

export function taskMessagesToChatItems(
  msgs: TaskMessage[],
  labels?: { developer?: string; planner?: string; reviewer?: string },
): ChatItem[] {
  const items: ChatItem[] = [];
  for (const msg of msgs) {
    if (msg.messageType === 'cycle') {
      // A task cycle: a card that opens the cycle's own chat session. Its role
      // and outcome are fixed at cycle start/end; the label is captured per run.
      const role = msg.cycleRole ?? 'developer';
      items.push({
        kind: 'cycle',
        sessionId: msg.sessionId ?? '',
        agentId: msg.sessionAgentId ?? '',
        role,
        outcome: msg.cycleOutcome ?? 'running',
        label: msg.agentLabel || labels?.[role],
        createdAt: msg.createdAt,
      });
      continue;
    }
    if (msg.messageType === 'system' || msg.messageType === 'block') {
      items.push({ kind: 'notice', text: serverText(msg.content, msg), variant: msg.messageType, createdAt: msg.createdAt });
      continue;
    }
    if (msg.messageType === 'tool_call') {
      // Stored as `${name} ${JSON.stringify(args)}`; results are not persisted.
      const sp = msg.content.indexOf(' ');
      const name = sp === -1 ? msg.content : msg.content.slice(0, sp);
      let args: unknown = {};
      if (sp !== -1) {
        try {
          args = JSON.parse(msg.content.slice(sp + 1));
        } catch {
          args = msg.content.slice(sp + 1);
        }
      }
      items.push({ kind: 'tool', id: msg.toolCallId || String(msg.id), name, args, result: '', createdAt: msg.createdAt });
      continue;
    }
    if (msg.messageType === 'plan') {
      // Stored per-message identity wins; plan is structurally always the planner.
      items.push({ kind: 'assistant', text: `**📋 ${i18n.t('cycle.planSubmitted')}**\n\n${msg.content}`, streaming: false, label: msg.agentLabel || labels?.planner, createdAt: msg.createdAt });
      continue;
    }
    if (msg.messageType === 'review') {
      // Stored role is 'user' (replayed as agent feedback), but the reviewer agent
      // produced it — render as a labeled bubble so it's clear who reviewed.
      items.push({ kind: 'assistant', text: `**🔎 ${i18n.t('cycle.codeReview')}**\n\n${msg.content}`, streaming: false, label: msg.agentLabel || labels?.reviewer, createdAt: msg.createdAt });
      continue;
    }
    if (msg.code === 'requestFeedback') {
      items.push({ kind: 'assistant', text: msg.content, streaming: false, label: i18n.t('taskCard.request.feedback'), createdAt: msg.createdAt });
      continue;
    }
    if (msg.role === 'user' && typeof msg.ownText === 'string') {
      if (msg.ownText) items.push({ kind: 'user', text: msg.ownText, createdAt: msg.createdAt });
      const label = `${msg.agentLabel ?? ''} · ${i18n.t('taskCard.coordinates')}`;
      if (msg.note) items.push({ kind: 'assistant', text: msg.note, streaming: false, label, createdAt: msg.createdAt });
      continue;
    }
    if (msg.role === 'user') {
      items.push({ kind: 'user', text: msg.content, createdAt: msg.createdAt });
      continue;
    }
    // assistant (chat / heartbeat / heartbeat_live / review / yield)
    let text = serverText(msg.content, msg);
    let thinking = '';
    if (msg.content.startsWith('[')) {
      try {
        const parsed = JSON.parse(msg.content);
        if (Array.isArray(parsed)) {
          const t = parsed.find((b: { type?: string; content?: string }) => b.type === 'thinking');
          const x = parsed.find((b: { type?: string; content?: string }) => b.type === 'text');
          if (t?.content) thinking = t.content;
          if (x?.content) text = x.content;
        }
      } catch {
        // keep raw content
      }
    }
    if (thinking) items.push({ kind: 'thinking', text: thinking, createdAt: msg.createdAt });
    // Stored per-message identity (captured at run time — accurate for the phase
    // that produced it) wins; fall back to the developer heuristic for older
    // messages and for chat bubbles the agent wrote via task_add_message.
    items.push({ kind: 'assistant', text, streaming: false, label: msg.agentLabel || labels?.developer, createdAt: msg.createdAt });
  }
  return items;
}
