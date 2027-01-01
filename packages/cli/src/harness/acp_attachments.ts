// The files of a chat message, as the blocks of an ACP prompt. An image goes as
// an image to the agents that declare they take them; any other file, and an
// image the agent would refuse, goes as a link to its path, which every ACP
// agent must accept and can open with its own tools.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ContentBlock } from '@agentclientprotocol/sdk/unstable';
import { attachmentsDir } from '../session/store.js';
import type { MessageRecord, ToolAttachmentRecord } from '../session/types.js';

/** What the models behind the agents read. Another type makes them refuse the
 *  request, and with it every later one of the same session. */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** `note` is for the user: what the agent was not shown, '' when nothing. */
export async function attachmentBlocks(
  attachments: ToolAttachmentRecord[] | undefined,
  sessionId: string | undefined,
  takesImages: boolean,
): Promise<{ blocks: ContentBlock[]; note: string }> {
  const blocks: ContentBlock[] = [];
  const unseen: string[] = [];
  const lost: string[] = [];
  for (const att of attachments ?? []) {
    const name = att.name || att.id;
    const file = join(attachmentsDir(sessionId || 'default'), att.id);
    try {
      const data = await readFile(file);
      if (takesImages && IMAGE_TYPES.includes(att.mime)) {
        blocks.push({ type: 'image', mimeType: att.mime, data: data.toString('base64') });
        continue;
      }
      blocks.push({ type: 'resource_link', name, uri: pathToFileURL(file).href, mimeType: att.mime, size: data.length });
      if (att.mime.startsWith('image/')) unseen.push(name);
    } catch (err) {
      console.warn(`[acp] attachment ${att.id} could not be read:`, err);
      lost.push(name);
    }
  }
  const notes = [
    unseen.length > 0
      ? `[Not sent as an image: ${unseen.join(', ')}. This agent does not accept ${takesImages ? 'this image format' : 'images'}; it was given the path of the file instead.]`
      : '',
    lost.length > 0 ? `[Not sent, because the file could not be read: ${lost.join(', ')}.]` : '',
  ];
  return { blocks, note: notes.filter(Boolean).join('\n\n') };
}

/** Past messages for a session that starts again from their text: where their
 *  files are is written in it. */
export function withAttachmentPaths(history: MessageRecord[], sessionId: string | undefined): MessageRecord[] {
  return history.map((m) => {
    if (m.role !== 'user' || !m.attachments?.length) return m;
    const files = m.attachments.map((a) => `[Attached file: ${join(attachmentsDir(sessionId || 'default'), a.id)}]`);
    return { ...m, expanded: [m.expanded ?? m.content, ...files].filter(Boolean).join('\n') };
  });
}
