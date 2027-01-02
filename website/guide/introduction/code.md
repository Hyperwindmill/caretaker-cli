# Code

In the web and desktop app you can open the files of a conversation's folder beside the chat, look at what the agent did and correct it by hand.

## Opening a file

- In the chat, the **&lt;/&gt;** button on an operation that read or changed a file opens it at the line concerned.
- The **+** after the last tab of the [panel on the right](./conversations#the-panel-on-the-right) has **Code**, which opens the tree of the folder. It is available from the first message of a conversation on.
- In the tab, <kbd>Ctrl</kbd>+<kbd>P</kbd> (<kbd>⌘P</kbd> on a Mac) finds a file by part of its name or path.

The folder is the conversation's, or its [worktree](./conversations#in-a-worktree) when it has one. What git ignores is greyed in the tree and left out of the search. Images are shown; files over 2 MB, or that are not text in UTF-8, are not.

The button at the top right of the tab gives the code the whole window, and back.

## Editing and saving

Nothing is saved by itself: press <kbd>Ctrl</kbd>+<kbd>S</kbd> (<kbd>⌘S</kbd>) or **Save**. A dot marks what is not saved. It is still there when you go to another conversation and come back, but not when the page is reloaded or closed: you are asked first.

You and the agent can work on the same files:

- A file the agent changes while you have it open is updated before your eyes, if you have nothing unsaved in it.
- If you have, nothing is touched: the tab says so, and you choose between reloading the file, which discards your changes, and saving yours over it.
- With your next message, the agent is told which files you have saved by hand, so that it reads them again. Providers that run on caretaker's own tools are also refused when they try to write a whole file over one that changed after they read it.

## Sending code to the agent

Select some lines and press **Quote in the message**: they go in the message box with the file's path and the line numbers.

## Who can use it

Whoever can open caretaker's page can read and change the files of its conversations' folders, as they can already have an agent do it: keep the address on your own network, as explained in [Getting started](./getting-started#run-the-web-app-in-docker). Nothing outside the folder can be reached, and the [API port](../integrations/api) does not give access to files.

The terminal app and the VSCode sidebar do not have it: there you already have an editor.
