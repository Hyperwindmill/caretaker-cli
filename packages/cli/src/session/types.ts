// Persistent chat-session record types. Each session lives in a single JSONL
// file at <dataDir>/sessions/<agentId>/<sessionId>.jsonl. Records are
// append-only; meta updates (e.g. retitle) are emitted as a fresh meta line
// — the latest one wins on read. Schema version `v` is per-record so we can
// evolve individual record types without breaking forward-compat: an unknown
// `v` or `type` is skipped with a warning instead of failing the whole replay.
//
// MessageRecord mirrors the chat_messages row shape from caretaker server's
// schema (role + content + optional parts/toolCallId/usage), so the server's
// `mapRowsToChatMessages` logic can be ported here with minimal adaptation.

import type { ForgeKind, SupervisedCall, WakeEvent } from '../types.js';

export type AssistantPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; args: unknown };

export type AssistantUsage = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
};

/** What an ACP agent says of its own context (`usage_update`). */
export type ReportedContext = { used: number; size: number };

/** The git worktree a conversation works in: `workingDir` is inside `path`. */
export interface SessionWorktree {
  path: string;
  branch: string;
  /** The folder it was made from, where the conversation belongs. */
  from: string;
}

/** The pull request (GitLab: merge request) of a conversation's branch, and the
 *  commit it was last given. */
export interface SessionRequest {
  service: ForgeKind;
  number: number;
  url: string;
  branch: string;
  base: string;
  commit: string;
}

export interface LeftWorktree extends SessionWorktree {
  /** Where in it the conversation worked. */
  workingDir: string;
}

export interface SessionMetaRecord {
  v: 1;
  type: 'session_meta';
  id: string;
  agentId: string;
  title: string;
  createdAt: string;
  /** Claude Code CLI session id for claude-code runner agents; the next
   *  turn resumes it via `claude -p --resume <id>`. */
  claudeSessionId?: string;
  /** ACP session id for acp runner agents; reused across turns and offered
   *  to session/load when the agent supports it. */
  acpSessionId?: string;
  /** Autonomous task cycle sessions only. Cycle sessions are hidden from chat
   *  lists (`listForAgent`) and deleted with their task. */
  taskId?: string;
  projectId?: string;
  taskRole?: 'developer' | 'planner' | 'reviewer';
  /** The directory the conversation works in, set when it is created and by the
   *  `set_workspace` tool (together with `projectId`). '' = none was chosen.
   *  Absent in older files: see folders.ts. */
  workingDir?: string;
  /** Web server only (`cli/web/chat_worktree.ts`). */
  worktree?: SessionWorktree;
  /** The worktree it has gone back to its folder from, still there: closing it, or
   *  going back to it, is for the user or the agent to say. Never with `worktree`. */
  leftWorktree?: LeftWorktree;
  /** The branch of the worktree it had, after that was closed. */
  closedBranch?: string;
  request?: SessionRequest;
  /** What was chosen in the plugins' menus above the message box, by
   *  `<plugin id>/<menu id>`. Written by the web server only. */
  pluginChoices?: Record<string, string>;
  /** The reasoning level chosen in the chat, as the provider names it: '' =
   *  automatic, absent = none chosen, so the agent's default. Kept when the model in use does not have it. */
  reasoning?: string;
  /** The agent does not work itself: it starts caretaker tasks in the project
   *  `projectId` (`cli/web/coordinator/`). The user turns it on and off: false =
   *  it did before, absent = it never has. */
  coordinator?: boolean;
  /** Put in the archive at this time. Whatever is written in the file later takes
   *  it out again: read `SessionListEntry.archived`, not this. */
  archivedAt?: string;
  /** Taken out of it by the user: its age for the automatic archive starts here. */
  restoredAt?: string;
}

export type Role = 'user' | 'assistant' | 'tool' | 'compaction';

/** Where a conversation was compacted. What the model is sent from there on is
 *  worked out from it (`harness/compaction.ts`); the messages stay as they are. */
export interface CompactionInfo {
  /** `light`: the results of old tool calls left out. `summary`: a note in place
   *  of the older part. */
  kind: 'light' | 'summary';
  /** Tokens before and, estimated, after. */
  before: number;
  after: number;
  /** How many of the messages right before this record are kept. */
  keep: number;
  /** A kept result longer than this many characters is shortened. */
  cut: number;
  /** Summary only: how many characters of the user's own messages go with it. */
  words?: number;
}

export interface ToolAttachmentRecord {
  mime: string;
  id: string;
  name?: string;
}

export interface MessageRecord {
  v: 1;
  /** `compaction` has a type of its own so that older versions skip it. */
  type: 'message' | 'compaction';
  id: string;
  role: Role;
  /** Canonical text content. For assistant rows: textConcat(parts) — the same
   *  invariant the server keeps in chat_messages.content. May be empty when
   *  an assistant turn produced only tool_use blocks. */
  content: string;
  /** User only: what the model received in place of `content`, when the user
   *  typed `/name args` and it expanded to a command or a skill. */
  expanded?: string;
  /** User only: the part of `content` the user wrote, when not all of it is
   *  theirs (Telegram: other people, forwarded messages). The supervisor takes
   *  permission from nothing else. */
  ownText?: string;
  /** User only: caretaker wrote it, for the agent to go on by itself (`cli/web/wakes.ts`). */
  wake?: WakeEvent[];
  /** Structured assistant blocks (text / thinking / tool_use). Assistant only. */
  parts?: AssistantPart[];
  /** Tool only — links the result back to its assistant tool_use id. */
  toolCallId?: string;
  /** Assistant only: the model that wrote it, as its provider or its agent
   *  names it. Absent when unknown, and in older files. */
  model?: string;
  /** Assistant only, openai-style only. */
  usage?: AssistantUsage;
  /** Assistant only, ACP agents that report it. */
  context?: ReportedContext;
  attachments?: ToolAttachmentRecord[];
  /** Compaction only; `content` is then the note, or empty. */
  compaction?: CompactionInfo;
  /** Task cycle closing notice (handoff recap). Feeds the memory sweep for
   *  task sessions; rendered as a notice in the cycle viewer. */
  recap?: true;
  /** Tool only: what the supervisor approved in the user's place, the call
   *  itself or those of the sub-agent it ran. */
  supervised?: SupervisedCall[];
  createdAt: string;
}

export type SessionRecord = SessionMetaRecord | MessageRecord;

export interface Session {
  meta: SessionMetaRecord;
  messages: MessageRecord[];
}
