// The agent's side of the canvases (store.ts). The tools are bound to one chat
// conversation: they change its canvases only, and also read the saved ones of
// any other (what the user keeps as a reference, such as a style). So they are
// not in the registry: a web chat turn adds them (cli/web/canvas_turn.ts), the
// only surface with a panel to show them in.

import type { Tool, ToolResult } from '../harness/tools/index.js';
import { stepTools } from './step_tools.js';
import { stepsForAgent } from './steps.js';
import {
  changeCanvas,
  cleanName,
  createCanvas,
  MAX_CANVAS_CHARS,
  readCanvas,
  savedCanvases,
  sessionCanvases,
  type Canvas,
  type CanvasFormat,
} from './store.js';
import { about, CANVAS_PREFIX, error, text, withArgs } from './tool_kit.js';

export { CANVAS_PREFIX };
/** The one entry of the tool pickers for all of them. */
export const CANVAS_POLICY = `${CANVAS_PREFIX}*`;

const CONTENT_HELP = [
  'Markdown is right for notes, documents and reports: write plain elements and nothing about looks, a style matching the app is applied. Task lists (`- [ ]`, `- [x]`) become checkboxes that only you can change, by updating the canvas.',
  'Use HTML for layouts, charts and interactive pages. Send only the body content; the same style applies to plain elements, and your own <style> and <script> work. CSS variables: --text, --muted, --bg, --panel, --line, --accent, --ok, --warn, --bad. Use them for colours instead of fixed ones: they follow the theme, and turn light on paper, where the user may print the canvas.',
  'The page is isolated: no network at all, so no CDN scripts, web fonts, remote images or fetch. Write vanilla JavaScript inline, draw with SVG or <canvas>, embed images as data: URLs. It has no storage, and what the user types in it is not saved and you do not see it.',
].join('\n');

const ID = {
  type: 'string',
  description: 'Id of the canvas, as returned by canvas_create or canvas_read.',
};

export function canvasTools(sessionId: string): Tool[] {
  const own = async (id: string): Promise<Canvas | null> => {
    const canvas = await readCanvas(id);
    return canvas?.sessionId === sessionId ? canvas : null;
  };
  /** Of another conversation, or of none: to read only. */
  const kept = async (id: string): Promise<Canvas | null> => {
    const canvas = await readCanvas(id);
    return canvas?.saved ? canvas : null;
  };
  const missing = async (id: string): Promise<ToolResult> =>
    error(
      (await kept(id))
        ? `canvas "${id}" was saved from another conversation and can only be read here. Make a new one with canvas_create instead.`
        : `no canvas "${id}" in this conversation. Call canvas_read without an id to list them.`,
    );

  return [
    {
      name: `${CANVAS_PREFIX}canvas_create`,
      description: `Show content to the user in a canvas: a named tab in a panel beside the chat. Use it for what is worth reading or keeping on its own (a report, a comparison, a chart, a small interactive page), not for short answers. For a plan the user should approve use plan_create, and for the steps of your own work checklist_create. Do not repeat the content in the chat. When the user names a saved canvas as the style or the model to follow, read it with canvas_read first.\n\n${CONTENT_HELP}`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short name, shown on the tab.' },
          format: { type: 'string', enum: ['markdown', 'html'] },
          content: { type: 'string', description: 'The whole content.' },
        },
        required: ['name', 'format', 'content'],
      },
      execute: withArgs(async (args) => {
        const name = cleanName(text(args, 'name'));
        const content = text(args, 'content');
        const format = args.format as CanvasFormat;
        if (!name) return error('name is required.');
        if (format !== 'markdown' && format !== 'html')
          return error('format must be "markdown" or "html".');
        if (!content.trim())
          return error(
            'content is required. If you sent it, the arguments were not valid JSON or were cut off: send less at once, and add the rest with canvas_update.',
          );
        if (content.length > MAX_CANVAS_CHARS)
          return error(`content is longer than ${MAX_CANVAS_CHARS} characters.`);
        return about(
          await createCanvas({ name, format, content, sessionId }),
          'Created and shown.',
        );
      }),
    },
    {
      name: `${CANVAS_PREFIX}canvas_update`,
      description:
        'Change what a canvas holds; its name stays. Give `old_text` and `new_text` to replace one passage of the source, which must occur exactly once: the way to tick an item or fix a part. Or give `content` to replace everything, with `format` to change that too.',
      parameters: {
        type: 'object',
        properties: {
          id: ID,
          old_text: { type: 'string', description: 'Exact text to replace, as in the source.' },
          new_text: { type: 'string', description: 'What to put in its place; empty removes it.' },
          content: { type: 'string', description: 'The whole new content.' },
          format: { type: 'string', enum: ['markdown', 'html'] },
        },
        required: ['id'],
      },
      execute: withArgs(async (args) => {
        const id = text(args, 'id');
        const target = await own(id);
        if (!target) return missing(id);
        if (target.kind)
          return error(`canvas "${id}" is a ${target.kind}: change it with ${target.kind}_update.`);
        const oldText = text(args, 'old_text');
        const whole = text(args, 'content');
        if (!oldText === !whole.trim())
          return error('give either old_text and new_text, or content.');
        if (oldText && typeof args.new_text !== 'string')
          return error('new_text is required with old_text.');
        const format =
          whole && (args.format === 'markdown' || args.format === 'html') ? args.format : undefined;
        try {
          const canvas = await changeCanvas(id, (before) => {
            let content = whole;
            if (oldText) {
              const count = before.content.split(oldText).length - 1;
              if (count !== 1) {
                throw new Error(
                  count === 0
                    ? 'old_text was not found. Read the canvas with canvas_read and copy the text exactly.'
                    : `old_text occurs ${count} times. Include more of the text around it.`,
                );
              }
              content = before.content.split(oldText).join(text(args, 'new_text'));
            }
            if (content.length > MAX_CANVAS_CHARS)
              throw new Error(`content is longer than ${MAX_CANVAS_CHARS} characters.`);
            return { content, ...(format ? { format } : {}) };
          });
          return canvas ? about(canvas, 'Updated.') : missing(id);
        } catch (err) {
          return error((err as Error).message);
        }
      }),
    },
    {
      name: `${CANVAS_PREFIX}canvas_read`,
      description:
        'Read the source of a canvas; of a plan or a checklist, its steps with their ids and how far they are, and whether the plan is approved. Without an id, list the canvases of this conversation (the user may have renamed or closed some) and those the user saved from any other, which can only be read: templates, styles, references.',
      parameters: { type: 'object', properties: { id: ID } },
      execute: withArgs(async (args) => {
        const id = text(args, 'id');
        if (id) {
          const canvas = (await own(id)) ?? (await kept(id));
          return canvas
            ? { content: canvas.kind ? stepsForAgent(canvas) : canvas.content }
            : missing(id);
        }
        const all = await sessionCanvases(sessionId);
        const others = (await savedCanvases()).filter((c) => c.sessionId !== sessionId);
        const lines = all.map(
          (c) =>
            `- ${c.id}: "${c.name}" (${c.kind ?? c.format}, tab ${c.open ? 'open' : 'closed'})`,
        );
        if (all.length === 0) lines.push('This conversation has no canvas.');
        if (others.length > 0) {
          lines.push('', 'Saved by the user, read-only here:');
          lines.push(...others.map((c) => `- ${c.id}: "${c.name}" (${c.kind ?? c.format})`));
        }
        return { content: lines.join('\n') };
      }),
    },
    {
      name: `${CANVAS_PREFIX}canvas_open`,
      description:
        'Bring a canvas of this conversation on screen, opening its tab again if it was closed.',
      parameters: { type: 'object', properties: { id: ID }, required: ['id'] },
      execute: withArgs(async (args) => {
        const id = text(args, 'id');
        const canvas =
          (await own(id)) && (await changeCanvas(id, () => ({ open: true }), { show: true }));
        return canvas ? about(canvas, 'Shown.') : missing(id);
      }),
    },
    {
      name: `${CANVAS_PREFIX}canvas_close`,
      description: 'Close the tab of a canvas. The canvas is kept, and the user can open it again.',
      parameters: { type: 'object', properties: { id: ID }, required: ['id'] },
      execute: withArgs(async (args) => {
        const id = text(args, 'id');
        const canvas = (await own(id)) && (await changeCanvas(id, () => ({ open: false })));
        return canvas ? about(canvas, 'Closed.') : missing(id);
      }),
    },
    {
      name: `${CANVAS_PREFIX}canvas_rename`,
      description: 'Rename a canvas. Only when the user asks for it: the name may be theirs.',
      parameters: {
        type: 'object',
        properties: { id: ID, name: { type: 'string', description: 'The new name.' } },
        required: ['id', 'name'],
      },
      execute: withArgs(async (args) => {
        const id = text(args, 'id');
        const name = cleanName(text(args, 'name'));
        if (!name) return error('name is required.');
        const canvas = (await own(id)) && (await changeCanvas(id, () => ({ name })));
        return canvas ? about(canvas, 'Renamed.') : missing(id);
      }),
    },
    ...stepTools({ sessionId, own, missing }),
  ];
}
