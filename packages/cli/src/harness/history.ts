// Map persisted MessageRecord[] (the canonical session-store shape) to
// OpenAI-compatible ChatMessage[] for replay against the provider.
//
// Ported from caretaker server's src/runner/chat_messages.ts
// (mapRowsToChatMessages). Behavior preserved 1:1:
//  - user → {role:"user", content} (`expanded` when `/name` was launched)
//  - assistant with parts → {role:"assistant", content: text-only or null,
//                            tool_calls?: [...]}
//  - assistant without parts (legacy) → {role:"assistant", content}
//  - tool → {role:"tool", tool_call_id, content}; orphan tool rows (no
//    matching tool_use id in any prior assistant row) are dropped.

//
// Every tool call comes out with exactly one result, right after its turn, and
// with an id of its own: the APIs refuse a conversation where that is not so.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AssistantPart, MessageRecord } from '../session/types.js';
import type { ChatMessage } from './provider.js';
import { attachmentsDir } from '../session/store.js';

function textConcat(parts: AssistantPart[]): string {
  return parts
    .filter((p): p is Extract<AssistantPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('');
}

export function mapMessagesToChat(messages: MessageRecord[], sessionId?: string): ChatMessage[] {
  const out: ChatMessage[] = [];
  const usedIds = new Set<string>();
  /** The last turn's calls still without a result; `saved` = the stored id. */
  let open: Array<{ saved: string; id: string }> = [];
  let images: any[] = [];

  const closeCalls = () => {
    // A run stopped while a tool was working left its call without a result.
    for (const { id } of open) out.push({ role: 'tool', tool_call_id: id, content: 'Error: interrupted' });
    if (images.length > 0) out.push({ role: 'user', content: images });
    open = [];
    images = [];
  };

  for (const m of messages) {
    if (m.role !== 'tool') closeCalls();
    if (m.role === 'user') {
      const text = m.expanded ?? m.content;
      if (m.attachments && m.attachments.length > 0) {
        let textContent = text;
        const imageParts: any[] = [];
        for (const att of m.attachments) {
          const displayName = att.name || att.id;
          textContent += `\n\n[Allegato: ${displayName} (ID: ${att.id})]`;
          if (att.mime.startsWith('image/')) {
            try {
              const filePath = join(attachmentsDir(sessionId || 'default'), att.id);
              const data = readFileSync(filePath);
              const base64 = data.toString('base64');
              imageParts.push({
                type: 'image_url',
                image_url: {
                  url: `data:${att.mime};base64,${base64}`,
                },
              });
            } catch (err) {
              console.error(`[history] failed to read user image attachment ${att.id}:`, err);
            }
          }
        }
        if (imageParts.length > 0) {
          out.push({
            role: 'user',
            content: [
              { type: 'text', text: textContent },
              ...imageParts,
            ],
          });
        } else {
          out.push({ role: 'user', content: textContent });
        }
      } else {
        out.push({ role: 'user', content: text });
      }
      continue;
    }
    if (m.role === 'assistant') {
      if (Array.isArray(m.parts)) {
        const text = textConcat(m.parts);
        const toolCalls = m.parts
          .filter((p): p is Extract<AssistantPart, { type: 'tool_use' }> => p.type === 'tool_use')
          .map((p) => {
            // Some providers number the calls of each answer from zero.
            let id = p.id || 'call';
            for (let n = 2; usedIds.has(id); n++) id = `${p.id || 'call'}_${n}`;
            usedIds.add(id);
            open.push({ saved: p.id, id });
            return {
              id,
              type: 'function' as const,
              function: { name: p.name, arguments: JSON.stringify(p.args ?? {}) },
            };
          });
        out.push({
          role: 'assistant',
          content: text.length > 0 ? text : null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        });
      } else {
        out.push({ role: 'assistant', content: m.content });
      }
      continue;
    }
    if (m.role === 'tool') {
      const at = open.findIndex((c) => c.saved === m.toolCallId);
      if (at < 0) continue;
      const [{ id }] = open.splice(at, 1);
      out.push({ role: 'tool', tool_call_id: id, content: m.content });

      if (m.attachments && m.attachments.length > 0) {
        const parts: any[] = [{ type: 'text', text: 'Attachment from tool:' }];
        for (const att of m.attachments) {
          try {
            const filePath = join(attachmentsDir(sessionId || 'default'), att.id);
            const data = readFileSync(filePath);
            const base64 = data.toString('base64');
            parts.push({
              type: 'image_url',
              image_url: {
                url: `data:${att.mime};base64,${base64}`,
              },
            });
          } catch (err) {
            console.error(`[history] failed to read attachment ${att.id}:`, err);
          }
        }
        if (parts.length > 1) {
          images.push(...parts);
        }
      }
    }
  }
  closeCalls();

  return out;
}
