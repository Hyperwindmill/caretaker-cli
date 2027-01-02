# Code

In the web and desktop app you can open the files of a conversation's folder beside the chat, look at what the agent did and correct it by hand.

## Opening a file

- In the chat, the **&lt;/&gt;** button on an operation that read or changed a file opens it at the line concerned.
- The path of a file written in a message is a link that opens it, at the line when there is one (`src/app.ts:42`). A name alone is enough when only one file of the folder has it. Paths inside a block of code are not links.
- The **+** after the last tab of the [panel on the right](./conversations#the-panel-on-the-right) has **Code**, which opens the tree of the folder. It is available from the first message of a conversation on.
- In the tab, <kbd>Ctrl</kbd>+<kbd>P</kbd> (<kbd>⌘P</kbd> on a Mac) finds a file by part of its name or path.

The folder is the conversation's, or its [worktree](./conversations#in-a-worktree) when it has one. What git ignores is greyed in the tree and left out of the search. Images are shown; files over 2 MB, or that are not text in UTF-8, are not.

The button at the top right of the tab gives the code the whole window, and back.

## Editing and saving

Nothing is saved by itself: press <kbd>Ctrl</kbd>+<kbd>S</kbd> (<kbd>⌘S</kbd>) or **Save**. A dot marks what is not saved. It is still there when you go to another conversation and come back, but not when the page is reloaded or closed: you are asked first.

You and the agent can work on the same files:

- A file the agent changes while you have it open is updated before your eyes, if you have nothing unsaved in it.
- If you have, nothing is touched: the tab says so, and you choose between reloading the file, which discards your changes, and saving yours over it.
- With your next message, the agent is told which files you have saved by hand or put back, so that it reads them again. Providers that run on caretaker's own tools are also refused when they try to write a whole file over one that changed after they read it.

## Looking at what has changed

When the folder is in a git repository, **Changes**, above the list of files, shows the files that are different from the last commit, whoever changed them, with the lines added and removed. Choose one: what is new is green, what was there before is red, and the stretches that are the same are folded (click one to open it). It is the same editor, so you can correct a line where you read it.

- **Discard** on a piece puts back what was there before. Like any other edit it has to be saved, and <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes it.
- **Discard the file** puts the whole file back at once, after asking you, because it cannot be undone. A new file is deleted. A deleted one can be restored.

What you do not discard stays: there is nothing to accept. Commits are made as always, by the agent, from the [terminal](./terminal) or when a worktree is closed.

A conversation in a [worktree](./conversations#in-a-worktree) can also show **The whole branch**: everything done since the branch was made, commits included. Discarding there is a new change, and does not touch the commits.

## Sending code to the agent

Select some lines and press **Quote in the message**: they go in the message box with the file's path and the line numbers.

While the Code tab is the one in view, the open file and the line of the cursor, or the lines selected, are shown above the message box. They go with your message, so that you can write "why is this here?" and the agent knows where to look. It is told the path and the lines, not what is in them, and whether you have something unsaved. Click the label not to tell it: it stays off until you click it again.

## Who can use it

Whoever can open caretaker's page can read and change the files of its conversations' folders, as they can already have an agent do it: keep the address on your own network, as explained in [Getting started](./getting-started#run-the-web-app-in-docker). Nothing outside the folder can be reached, and the [API port](../integrations/api) does not give access to files.

The terminal app and the VSCode sidebar do not have it: there you already have an editor.
