// The texts of the server that a person reads in the GUI: errors and the notes
// a task's thread keeps. They are written and saved in English, with a code the
// GUI translates by (webview-ui `server_text.ts`, keys `server.<code>`; a test
// there keeps the two in step). A text without a code is shown as it is.

export const TEXTS = {
  'task.completed': 'Task completed.',
  'task.yield': 'Yield:',
  'task.created': 'Task created and activated.',
  'task.createdPlanning': 'Task created and activated (planning phase).',
  'task.activated': 'Task activated.',
  'task.activatedPlanning': 'Task activated (planning phase).',
  'task.unblocked': 'Task unblocked',
  'task.unpaused': 'Task unpaused',
  'task.archived': 'Task archived.',
  'task.unarchived': 'Task unarchived.',
  'task.edited': 'Task details updated.',
  'task.autoPaused': 'Auto-paused: no checklist progress after {{count}} iterations.',
  'task.timedOut':
    'This cycle was stopped at its time limit of {{seconds}} seconds. If the model needs longer, raise "Max run seconds per cycle" in the settings of the project.',
  'task.runError': 'Heartbeat error:',
  'task.interrupted':
    'Caretaker stopped while a cycle was running: the cycle is marked aborted and the task was released on restart.',
  'task.syncFailed': 'Repository sync failed — task blocked.',
  'task.branchDiverged': 'Task branch diverged from the remote — task blocked.',
  'task.dockerFailed': 'Docker container setup failed — task blocked.',
  'task.bootstrapFailed': 'Bootstrap failed — task blocked.',
  'task.pushFailed':
    'Push to remote failed — task blocked. The worktree is kept; fix the remote or token and unblock to retry.',
  'task.reviewFailed': 'The review could not run, so the task was not finalized:',
  'task.reviewExhausted': 'Review rounds exhausted ({{rounds}}) with findings still outstanding.',
  'task.supervisorRefused':
    'Calls the supervisor refused in the last cycle. To allow one, the owner says so in a message here:',
  'task.supervisorStopped':
    'The supervisor refused {{count}} calls in one cycle, so the task is blocked. They are listed in the thread: allow what is needed in a message, then unblock the task.',
  'task.teardownFailed': 'Teardown: {{failed}} of {{total}} command(s) failed — the worktree is removed anyway.',
  'task.teardownSkipped': 'Teardown skipped:',
  'task.merged': 'Merged into {{into}}.',
  'task.requestMergedPull':
    "Merged into {{into}} on the site. The project's folder does not have it yet: pull there before you start a task that needs it.",
  'task.requestOpened': 'Pull request opened: {{url}}',
  'error.taskRunning': 'Task is currently running. Wait for it to finish or pause it first.',
  'error.agentNotFound': 'Agent "{{id}}" not found.',
  'error.emptyTitle': 'Title cannot be empty.',
  'error.discardAborted': 'Discard aborted — worktree kept.',
  'error.mergeNoRepo':
    "The project's folder is not a git repository.",
  'error.mergeNoBranch':
    "The project's checkout is not on a branch: finish what is under way there, then try again.",
  'error.mergeWorktreeNoBranch':
    "The worktree is not on a branch: ask the agent to put its work on one, then try again.",
  'error.mergeBranchGone':
    "The branch {{branch}} no longer exists.",
  'error.mergeNotDone':
    "The task is not finished, so its work cannot be merged.",
  'error.mergeBusy':
    "The project's repository is being updated. Try again in a moment.",
  'error.mergeChanged':
    "Something changed since you looked. Check again what would be merged, then confirm.",
  'error.mergeDirty':
    "The project's folder has changes that are not committed. Commit them or set them aside, then try again:",
  'error.mergeConflicts':
    "It conflicts with {{into}}, so nothing was merged. Ask in the chat to have it solved:",
  'error.mergeFailed':
    "Git could not merge, and everything is as it was:",
  'error.mergeSync':
    "The project's repository could not be updated, so nothing was merged:",
  'error.mergeRemoteAhead':
    "Someone else pushed to {{branch}}. Ask in the chat to have those commits taken, then merge.",
  'error.mergePush':
    "The remote did not accept the push to {{into}}, so the merge was undone:",
  'error.requestNoRemote':
    "The project's repository has no remote where a request could be opened.",
  'error.requestNoService':
    "To open a request on {{host}}, choose in the project's settings whether it is GitHub or GitLab.",
  'error.requestNoAccess':
    "To open a request on {{host}}, run {{command}} where caretaker runs, or give the project an access token.",
  'error.requestNotHttps':
    "The project's access token is only sent over https. Correct the service's address in the project's settings.",
  'error.requestPush':
    "The branch {{branch}} could not be pushed, so no request was opened:",
  'error.requestNothing':
    "The request has nothing new for the task: no failed checks, conflicts or comments it has not been sent.",
  'error.requestFailed':
    "{{service}} refused:",
  'error.dirNotAbsolute': 'dir must be an absolute path',
  'error.dirMissing': 'dir is not an existing directory',
  'error.dirNotRepo': 'dir is not a git repository: the project file is meant to be committed',
  'error.apiPortInvalid': 'port must be an integer between 1 and 65535, or null to turn the API off.',
  'error.apiPortSame': 'The API port must differ from the web port.',
  'error.endpointMissing': 'Endpoint is required.',
  'error.endpointInvalid': 'The endpoint must be a valid URL.',
  'error.endpointCredentials': 'The endpoint must not contain credentials.',
  'error.endpointNotHttps':
    'Only https:// endpoints are allowed (http:// only for localhost, 127.0.0.1 or [::1]).',
  'error.tokenMissing': 'Token is required.',
  'error.protocolMismatch': 'Protocol mismatch: orchestrator reported {{got}}, expected {{expected}}.',
  'error.messageNotFound': 'Message not found.',
  'error.messageNotPending': 'Message is not pending.',
  'error.voiceDisabled': 'Voice mode is disabled. Enable it in Settings → Voice.',
  'error.voiceNoEndpoint': 'No voice endpoint configured. Set one in Settings → Voice.',
  'error.voiceNoModel': 'No transcription model configured.',
  'error.voiceUnreachable': 'Could not reach the voice endpoint:',
  'error.voiceNoRuntime': 'The built-in voice runtime is not installed.',
  'error.voiceNotInstalled': 'The {{name}} built-in voice is not installed. Install it in Settings → Voice.',
  'error.sttNotInstalled': 'The {{name}} transcription model is not installed. Install it in Settings → Voice.',
  'error.voiceBusy': 'An install of {{name}} is already in progress.',
  'error.voiceBusyDelete': 'An install is in progress; wait for it to finish.',
  'error.voiceStarting': 'A start is in progress; wait for it to finish before deleting.',
  'error.voiceNoTtsEndpoint': 'No separate TTS endpoint configured. Set one in Settings → Voice.',
  'error.voiceNotLocal': 'Cannot manage a local backend for a non-loopback endpoint ({{endpoint}}).',
  'error.loadConfig': 'Failed to load Caretaker config:',
  'error.saveConfig': 'Failed to save config:',
  'error.providerMissing': 'Provider "{{provider}}" for agent "{{agent}}" is missing from caretaker.json.',
  'error.noAgent': 'Agent not selected. Please select an agent from the dropdown.',
  'error.chatFolderGone': 'The folder of this conversation no longer exists:',
  'error.coordinatorNoProject': 'Only a conversation in the folder of a project can coordinate tasks.',
  'error.worktreeNoRepo': 'The folder of this conversation is not in a git repository, so it cannot have a worktree.',
  'error.worktreeNoCommit': 'The folder of this conversation is not in any commit yet: commit it first, then try again.',
  'error.worktreeBootstrap':
    "The project's bootstrap failed, so the worktree was removed and the message was not sent. Send it again to retry, or go on without a worktree:",
  'error.worktreeBusy': 'The agent is at work in this worktree. Wait for it to finish, or stop it.',
  'error.worktreeCommit': 'What is not committed in the worktree could not be committed, so nothing was removed:',
  'error.worktreeNone': 'This conversation has no worktree.',
  'error.chatNoFolder': 'This conversation has no folder.',
  'error.chatMoved': 'The conversation now works in another folder, so the file was not saved there:',
  'error.fileOutside': "The file is outside the conversation's folder.",
  'error.fileGone': 'The file is no longer there.',
  'error.fileChanged': 'The file was changed by someone else since you opened it.',
  'error.terminalModule': 'Terminals do not work on this computer:',
  'error.noFolder': 'Open a folder to use Caretaker — the agent runs against the workspace root.',
  'error.loadHistory': 'Failed to load conversation history',
  'error.archiveConversation': 'Failed to archive or restore conversation:',
  'error.deleteConversation': 'Failed to delete conversation:',
  'error.saveAgent': 'Failed to save agent:',
  'error.deleteAgent': 'Failed to delete agent:',
  'error.savePluginSource': 'Failed to save plugin source:',
  'error.deletePluginSource': 'Failed to delete plugin source:',
  'error.pluginExtensions': "Failed to change the plugin's extensions:",
  'error.saveMcpServer': 'Failed to save MCP server:',
  'error.deleteMcpServer': 'Failed to delete MCP server:',
  'error.serviceNotRunnable': 'Service "{{id}}" cannot be run manually',
  'error.loadTaskRuns': 'Failed to load task runs:',
  'error.loopText':
    'The model kept writing the same text, so caretaker stopped it. Try again: a lower reasoning level or another model can help.',
  'error.loopReasoning':
    'The model kept repeating the same reasoning, so caretaker stopped it. Try again: a lower reasoning level or another model can help.',
  'error.loopArguments':
    'The model kept repeating itself while it wrote a call to {{tool}}, so caretaker stopped it. The call was not run.',
  'error.loopCall':
    'The model called {{tool}} {{count}} times in a row with the same arguments and the same result, so caretaker stopped it.',
} as const;

export type TextCode = keyof typeof TEXTS;
export type TextParams = Record<string, string | number>;

/** What travels beside an English text. */
export interface Coded {
  code: TextCode;
  params?: TextParams;
}

/** `rest` follows the text as it is, whatever the language: details, the output
 *  of a command. */
export function coded(code: TextCode, params?: TextParams, rest = ''): Coded & { text: string } {
  const text = TEXTS[code].replace(/\{\{(\w+)\}\}/g, (slot, name) => String(params?.[name] ?? slot));
  return { text: text + rest, code, ...(params ? { params } : {}) };
}

/** The body of a refused request. */
export function codedError(code: TextCode, params?: TextParams, rest = ''): Coded & { error: string } {
  const { text, ...by } = coded(code, params, rest);
  return { error: text, ...by };
}

/** The text of an `error` message to the view. */
export function codedMessage(code: TextCode, params?: TextParams, rest = ''): Coded & { message: string } {
  const { text, ...by } = coded(code, params, rest);
  return { message: text, ...by };
}

/** An error whose text the view can translate. */
export class CodedError extends Error {
  readonly by: Coded;
  constructor(code: TextCode, params?: TextParams, rest = '') {
    const { text, ...by } = coded(code, params, rest);
    super(text);
    this.by = by;
  }
}

/** The content of a task message. */
export function codedNote(code: TextCode, params?: TextParams, rest = ''): Coded & { content: string } {
  const { text, ...by } = coded(code, params, rest);
  return { content: text, ...by };
}

/** The body for a text that comes from elsewhere, with its code when it has one. */
export function errorFrom(error: string): { error: string; code?: TextCode } {
  const code = codeOf(error);
  return code ? { error, code } : { error };
}

function codeOf(text: string): TextCode | undefined {
  return (Object.keys(TEXTS) as TextCode[]).find((code) => TEXTS[code] === text);
}

/** For the routes that refuse in plain text: the code goes in a header. */
export function textRefusal(text: string | (Coded & { text: string }), status: number): Response {
  const by = typeof text === 'string' ? { text, code: codeOf(text) } : text;
  const { text: body, ...message } = by;
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/plain; charset=UTF-8',
      ...(message.code ? { 'x-caretaker-message': encodeURIComponent(JSON.stringify(message)) } : {}),
    },
  });
}
