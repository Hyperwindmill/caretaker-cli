# @hyperwindmill/caretaker-protocol

## 0.69.0

No changes in this release.

## 0.68.0

No changes in this release.

## 0.67.0

No changes in this release.

## 0.66.1

No changes in this release.

## 0.66.0

No changes in this release.

## 0.65.1

No changes in this release.

## 0.65.0

No changes in this release.

## 0.64.0

No changes in this release.

## 0.63.0

No changes in this release.

## 0.62.0

### Minor Changes

- e6288c8: A chat in a project can coordinate instead of working: choose **Coordinate tasks** when you start it, and the agent hands every change to autonomous tasks, passes them what you write, word for word, and reads you the results, without touching files or running commands. Each task has a card in the chat with its state. These tasks start at once, and at most two of their cycles run together (Settings → General). Tasks of a project that is not a git repository now run one at a time. In the protocol, a task has `origin` and a task message `note` and `ownText`.

## 0.61.0

No changes in this release.

## 0.60.0

No changes in this release.

## 0.59.1

No changes in this release.

## 0.59.0

No changes in this release.

## 0.58.0

No changes in this release.

## 0.57.0

No changes in this release.

## 0.56.0

No changes in this release.

## 0.55.0

No changes in this release.

## 0.54.0

### Minor Changes

- 515c4c5: Caretaker speaks Italian as well as English, in the web interface, the desktop app and the VSCode sidebar. The language is picked in Settings → General and applies at once; left on Automatic, it is that of the browser or of VSCode. The tray menu and what the Telegram bot itself says follow the chosen language too. Prompts, what agents write, logs, the terminal interface and the API stay in English.
  
  Errors and the notes caretaker writes in a task keep their English text and now carry an optional `code` and `params`, so that a client can show them in another language. Plugin pages know the language through `useLanguage()`.
  
  The navigation column on the left is a little wider, to fit the longer names.
  
  The agent behind a Telegram bot now reads an English line, no longer an Italian one, when a message has images and no text.

## 0.53.0

No changes in this release.

## 0.52.0

No changes in this release.

## 0.51.0

No changes in this release.

## 0.50.0

No changes in this release.

## 0.49.2

No changes in this release.

## 0.49.1

No changes in this release.

## 0.48.0

### Minor Changes

- edb5759: First release of `@hyperwindmill/caretaker-protocol` (MIT, no dependencies): the remote orchestration protocol v1 (envelope, register and poll types, `parseMessage`, `needsApproval`, endpoint rules), the OpenAPI description of Caretaker's project and task routes with `isDocumentedRoute`, and the task statuses and phase rules (`activationPhase`, `completionPhase`, `reviewTransition`, `parseReviewVerdict`, the transition table). Caretaker and its `caretaker-tasks` board now take all of these from it instead of keeping copies.
