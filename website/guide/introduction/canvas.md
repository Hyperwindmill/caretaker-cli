# Canvas

A canvas is content an agent shows beside the chat instead of inside it: a plan, a checklist, a report, a comparison, a chart, a small interactive page. It is available in the web and desktop app.

Ask for it ("show me the plan in a canvas") or let the agent decide. It opens in the panel on the right, which has one tab per canvas after [Details](./conversations#the-panel-on-the-right), and the conversation gets a card for each one. Click the card to open the canvas again.

![A canvas beside the chat](/screenshots/canvas.png)

## The panel

- Drag its left edge to resize it. The width is the same for all the tabs, and is remembered.
- Click a tab's × to close it. The canvas is still there: open it from its card, or from **Closed canvases** in Details.
- The button at the right end hides the whole panel. The button at the end of the title bar shows it again.
- Double-click a tab to rename the canvas. You can also ask the agent to do it. It does not rename on its own.
- In a narrow window the panel covers the chat. Click outside it to close it.

The **⋯** menu holds the rest: make a copy, print or save as PDF, download as HTML or Markdown, delete.

On paper and in a PDF a canvas has its own style: light, with page margins and smaller text, and with the colours of its backgrounds. The HTML file you download prints the same way. A canvas whose page has fixed dark colours stays dark: ask the agent for a light version to print.

A canvas follows the conversation: when the agent changes it, the page updates and stays where you had scrolled.

## Plans

For a large piece of work, or when you ask for a plan, the agent shows one in a canvas: the reasons and the choices, then the phases, each with its state.

- **Approve and go ahead** sends a message that approves the plan, and the agent starts. You can also answer in the chat.
- **Changes or discard…** opens a box for your notes. **Ask for changes** sends them, and the agent updates the same plan. **Discard the plan** ends it: the plan stays readable, and the agent is told not to carry it out. Writing in the chat works too.
- When a plan changes after you approved it, the buttons come back: an approval is for the version you read.
- Only one plan at a time waits for your answer in a conversation. Until then the agent cannot show another.
- While it works, the agent marks each phase as in progress, done or skipped, and you see it at once. It can also read where the plan stands, so you can pick the work up later in the same conversation.

The agent is told to stop and wait for your answer. Nothing else holds it: if a tool must never run without you, set it to **Ask**.

A plan is otherwise like any canvas: you can save, copy, print and download it.

## Checklists

For work that starts without a plan, the agent can show a checklist: only the steps, with the same states. It needs no approval. A plan already has its own steps, so the same work never needs both.

A checklist belongs to its conversation: it has no pin, copy, print or download.

## Saving a canvas

A canvas belongs to its conversation and is deleted with it. To keep one, click the pin: it appears in the **Canvas** section of the main menu, where the saved ones open side by side as tabs, whatever conversation they come from.

A saved canvas is still the same canvas. If the agent changes it, you see the change in both places. To freeze a version, choose **Make a copy**: the copy goes to the Canvas section and no agent can change it. Both stay when the conversation is deleted.

## Reusing a saved canvas

Every agent with the canvas tools can list and read the saved canvases, whatever conversation or agent they come from. This makes a saved canvas a model for new ones: make one you like, with your colours and layout, save it as "House style", and in any other conversation ask for "a report in the style of House style".

From another conversation a saved canvas can only be read, so the model does not get spoiled. The agent makes a new canvas instead.

## Letting an agent use it

In the agent's settings:

- **OpenAI-compatible, OpenAI and Grok, and Anthropic API providers**: the tool picker has an entry for the canvases, `mcp__canvas__*`. It is on for new agents. For the agents you already have, turn it on yourself.
- **ACP agents and Claude Code**: the **Canvas** setting, off until you turn it on. A change applies from the next conversation.

The modes are the usual ones: **Off**, **Allow** and **Ask**, which shows a confirmation card before each call.

An agent sees the canvases of its own conversation and the saved ones. Scheduled runs and autonomous tasks do not have these tools.

## What a canvas can contain

The agent writes Markdown or HTML. Both get caretaker's style, so a document needs only plain elements. In a Markdown list with boxes, the boxes show what the agent recorded: ask the agent to tick one.

HTML can include its own styles and JavaScript, and runs isolated:

- it has no network access, so it cannot load scripts, fonts or images from the web, or send anything out;
- it cannot read caretaker, your files, or any cookie or storage of the browser;
- it cannot open windows by itself: a link opens in a new tab when you click it.

What you type or tick inside an HTML canvas is not saved, and the agent does not see it. It is lost when the page is reloaded or updated, or when you hide the panel.

An HTML file you download keeps the same limits on the network.
