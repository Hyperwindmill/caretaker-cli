// Messages typed while the agent works. Each chat surface keeps one queue per
// conversation: a message can be taken back until the harness takes it, at the
// next step of the run (RunOptions.takeQueued) or, where the runner cannot take
// input midway, as the prompt of a run that follows at once.

import path from 'node:path';
import { expandSlashInput } from '../commands/slash.js';
import { userMessage } from '../session/store.js';
import type { MessageRecord, ToolAttachmentRecord } from '../session/types.js';
import type { AgentConfig, ProviderConfig } from '../types.js';

/** A message as it leaves the message box. */
export interface ChatInput {
  /** Set by the view, which refers to the queued message by it. */
  id?: string;
  text: string;
  attachments?: Array<{ name: string; mime: string; base64: string }>;
}

export class MessageQueue<T extends ChatInput = ChatInput> {
  private items: T[] = [];

  constructor(private readonly provider: Pick<ProviderConfig, 'type'>) {}

  get size(): number {
    return this.items.length;
  }

  add(input: T): void {
    this.items.push(input);
  }

  /** False when it is no longer waiting. */
  remove(id: string): boolean {
    const at = this.items.findIndex((i) => i.id === id);
    if (at < 0) return false;
    this.items.splice(at, 1);
    return true;
  }

  /** Empty the queue: nothing of it will be sent. */
  drain(): T[] {
    return this.items.splice(0);
  }

  putBack(batch: T[]): void {
    this.items.unshift(...batch);
  }

  /** What goes to the model together, removed from the queue. An external agent
   *  only sees its own `/command` at the start of a prompt, so there such a
   *  message goes alone, and never into a run under way. */
  take(midRun: boolean): T[] {
    const external = this.provider.type === 'claude-code' || this.provider.type === 'acp';
    const command = external ? this.items.findIndex((i) => /^\/\S/.test(i.text.trim())) : -1;
    if (command === 0) return midRun ? [] : this.items.splice(0, 1);
    return this.items.splice(0, command < 0 ? this.items.length : command);
  }
}

/** One user record for messages sent together. A single record, so that the
 *  model gets the same turn now and when the session is replayed. */
export async function chatInputRecord(
  batch: ChatInput[],
  agent: AgentConfig,
  provider: ProviderConfig,
  save: (data: Buffer, ext: string) => Promise<string>,
  build: typeof userMessage = userMessage,
): Promise<MessageRecord> {
  const expanded = await Promise.all(batch.map((i) => expandSlashInput(i.text, agent, provider)));
  const attachments: ToolAttachmentRecord[] = [];
  for (const att of batch.flatMap((i) => i.attachments ?? [])) {
    const id = await save(Buffer.from(att.base64, 'base64'), path.extname(att.name) || '');
    attachments.push({ mime: att.mime, id, name: att.name });
  }
  const join = (texts: string[]) => texts.filter(Boolean).join('\n\n');
  return build(join(batch.map((i) => i.text)), {
    attachments: attachments.length > 0 ? attachments : undefined,
    expanded: expanded.some((e) => e !== null) ? join(batch.map((i, n) => expanded[n] ?? i.text)) : undefined,
  });
}

/** `RunOptions.takeQueued` over a queue. Never throws: a batch that could not
 *  be prepared goes back, and fails in the open as the next run's prompt. */
export function queuedTaker<T extends ChatInput>(
  queue: MessageQueue<T>,
  prepare: (batch: T[]) => Promise<MessageRecord>,
  onSent: (batch: T[]) => void,
): () => Promise<MessageRecord | null> {
  return async () => {
    const batch = queue.take(true);
    if (batch.length === 0) return null;
    try {
      const record = await prepare(batch);
      onSent(batch);
      return record;
    } catch (err) {
      console.warn('[chat] queued message not delivered midway:', err);
      queue.putBack(batch);
      return null;
    }
  };
}
