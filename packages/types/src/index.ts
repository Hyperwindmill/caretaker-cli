export type ProviderConfig = {
  name: string;
  /** Absent = 'openai' (OpenAI-compatible HTTP endpoint). 'openai-responses'
   *  and 'anthropic' = an endpoint speaking the OpenAI Responses API or the
   *  Anthropic Messages API, driven by the same loop.
   *  'claude-code' and 'acp' are external runners with a loop of their own. */
  type?: 'openai' | 'openai-responses' | 'anthropic' | 'claude-code' | 'acp';
  /** Base URL, with or without the final `/v1`. Unused when type === 'claude-code' | 'acp'. */
  endpoint: string;
  apiKey?: string;
  /** claude-code: path to the Claude Code CLI binary (default: 'claude' from PATH).
   *  acp: the ACP agent server executable (required — e.g. 'npx' or an absolute
   *  binary path). */
  command?: string;
  /** acp only: arguments for the spawned ACP agent server,
   *  e.g. ['@agentclientprotocol/claude-agent-acp']. */
  args?: string[];
  /** acp only: extra environment variables for the spawned agent process. */
  env?: Record<string, string>;
  /** acp only: context files the agent already self-loads (skipped from the
   *  fabricated context block), e.g. ['CLAUDE.md'] for claude-agent-acp,
   *  ['AGENTS.md'] for codex-acp. */
  selfLoadedContextFiles?: string[];
  /** acp only: id of the registry agent picked in the form, which shows it again
   *  on edit. Absent = a manual command, or saved before the id was kept. */
  acpAgentId?: string;
};

/** One agent from the ACP Agent Registry, normalized for the current
 *  platform. `dist: null` = the agent exists but has no distribution usable
 *  on this platform (shown disabled, never hidden). */
export type AcpAgentDist =
  | { kind: 'npx' | 'uvx'; command: string; args: string[]; env?: Record<string, string> }
  | {
      kind: 'binary';
      archive: string;
      cmd: string;
      args?: string[];
      env?: Record<string, string>;
      sha256?: string;
    };
export type AcpAgentPreset = {
  id: string;
  name: string;
  description: string;
  version: string;
  dist: AcpAgentDist | null;
  selfLoadedContextFiles: string[];
};

/** One entry in the **Services** settings collection (persisted under the
 *  `scheduler.tasks` key in caretaker.json — the key is kept for backward
 *  compatibility).
 *
 *  `heartbeat` and `email_triage` are cron-scheduled (for `email_triage`,
 *  `prompt` holds optional extra triage instructions). `telegram` is a poller. `email` is a
 *  credentials record: it holds one mailbox's IMAP and SMTP settings for the
 *  `mcp__email__*` tools and is never ticked (no strategy is registered for it). */
export type ServiceConfig = {
  id: string;
  name: string;
  type: 'heartbeat' | 'telegram' | 'email' | 'email_triage';
  enabled: boolean;
  /** Agent that runs this service. Empty for `email` — a credentials-only
   *  record has nothing to run. */
  agentId: string;
  /** 5-field cron. Meaningful for `heartbeat` only; the form fills a
   *  placeholder for the other types. */
  cron: string;
  workingDir?: string;
  /** Periodic instructions. `heartbeat` only; placeholder otherwise. */
  prompt: string;
  telegramBotToken?: string;
  telegramAllowedChats?: string;
  // ─── email (IMAP) ───────────────────────────────────────────────────
  /** IMAP server host, e.g. imap.gmail.com */
  imapHost?: string;
  /** IMAP port. 993 for implicit TLS, 143 for plaintext/STARTTLS. */
  imapPort?: number;
  /** Account/login name. */
  imapUser?: string;
  /** Password or app password. Encrypted at rest by saveConfig
   *  (encrypt() blob, see lib/encryption.ts). */
  imapPassword?: string;
  /** Implicit TLS. Unset/true = TLS. */
  imapSecure?: boolean;
  // ─── email (SMTP, outbound) ─────────────────────────────────────────
  /** SMTP server host, e.g. smtp.gmail.com. Required to send. */
  smtpHost?: string;
  /** SMTP port. 465 for implicit TLS, 587 for STARTTLS, 25 for plaintext. */
  smtpPort?: number;
  /** Implicit TLS (port 465). Unset/false = plaintext or STARTTLS if offered. */
  smtpSecure?: boolean;
  /** Envelope + header From. Unset = imapUser. */
  smtpFrom?: string;
  /** SMTP login, when it differs from the IMAP one. Unset = imapUser. */
  smtpUser?: string;
  /** SMTP password, when it differs from the IMAP one. Unset = imapPassword.
   *  Encrypted at rest by saveConfig (encrypt() blob, see lib/encryption.ts). */
  smtpPassword?: string;
  // ─── email (address allowlists) ─────────────────────────────────────
  /** Inbound allowlist: who may write *to* this account. Comma/newline
   *  separated glob patterns (`*` only), e.g. `*@example.com`. Enforced by the
   *  email_fetch tool; deliberately NOT checked against the outbound From. */
  allowedSenders?: string;
  /** Outbound allowlist: who this account may send to. Same glob syntax.
   *  Enforced by the email_send tool on every to/cc/bcc address. Empty or
   *  unset = no restriction. */
  allowedRecipients?: string;
  /** Agent ids allowed to use this account. Empty or unset = every agent.
   *  A scoped account is *invisible* to other agents — it is filtered out of
   *  email_list_accounts, and naming it returns "unknown account" — so the
   *  model cannot learn that a mailbox it may not touch exists. */
  allowedAgents?: string[];
  // ─── email_triage ───────────────────────────────────────────────────
  /** Id of the `email` service record to triage. */
  triageAccountId?: string;
  /** Who receives the report. Comma/newline separated addresses. */
  triageRecipients?: string;
  /** Max unread emails per run. Unset = default (clamped host-side). */
  triageMaxEmails?: number;
  /** Subject prefix of the report mail. Unset = `[Email Triage]`. */
  triageSubjectPrefix?: string;
};

/** @deprecated Renamed to {@link ServiceConfig}. Kept because the type is
 *  re-exported from the published CLI's `./types` entry point. */
export type ScheduledTaskConfig = ServiceConfig;

/** The services caretaker can open a pull request or a merge request on. */
export type ForgeKind = 'github' | 'gitlab';

export type ProjectConfig = {
  /** Opaque slug (see lib/project_slug.ts). Immutable after creation; embedded in container/image names, git refs, and paths under ~/.caretaker/. */
  id: string;
  name: string;
  description: string;
  workingDir: string;
  agentId: string;
  active: boolean;
  /** High-water mark for task sequence numbers in this project. Tasks get
   *  id `<projectId>-<seq>`; the counter never decreases, so a deleted
   *  task's id is never reused. Self-heals from existing tasks' seq. */
  nextTaskSeq?: number | null;
  /** Optional planner-role agent; falls back to the developer chain when unset. */
  plannerAgentId?: string | null;
  /** Optional reviewer-role agent; falls back to the developer chain when unset. */
  reviewerAgentId?: string | null;
  /** Planning phase default for tasks in this project. Unset = enabled. */
  planningEnabled?: boolean | null;
  /** DONE-review gate default for tasks in this project. Unset = enabled. */
  reviewEnabled?: boolean | null;
  /** SDD mode default for tasks in this project: planner may write .md files. Unset = disabled. */
  sddEnabled?: boolean | null;
  /**
   * Shell commands run once, in order, right after a task worktree is created
   * (worktree/git projects only), before the agent's first cycle — e.g.
   * `pnpm install`. The run stops at the first command that fails.
   */
  bootstrapCommands?: string[] | null;
  /**
   * Shell commands run once, in order, right before a task worktree is removed
   * (DONE, manual discard, task deletion) — the counterpart of bootstrapCommands,
   * e.g. dropping per-worktree databases. A failing command never blocks: the
   * others still run, the failure is recorded on the task, the worktree goes.
   */
  teardownCommands?: string[] | null;
  /**
   * Wall-clock budget (seconds) for a single heartbeat invocation, enforced as
   * an abort for every provider. Tasks inherit it. Unset = default (120s native,
   * 900s for claude-code).
   */
  maxRunSeconds?: number | null;
  /**
   * Docker image the autonomous task agent runs its shell work inside (e.g.
   * `node:26`). Unset/empty = run on the host worktree in place. Phase-1:
   * project-level only. The worktree is bind-mounted into the container at an
   * identical absolute path; only shell commands + bootstrap run in the
   * container, and file access is confined to the working dir.
   */
  dockerImage?: string | null;
  /**
   * HTTPS remote of the project repository. When set, the project is
   * remote-backed: the scheduler clones it on demand (into `workingDir`, or
   * `~/.caretaker/repos/<id>` when workingDir is blank), pulls before creating
   * a task worktree, and pushes task branches back. Unset = plain local project.
   */
  repositoryUrl?: string | null;
  /**
   * Access token for `repositoryUrl` (HTTPS, username `x-access-token`).
   * Encrypted at rest by saveConfig (encrypt() blob, see lib/encryption.ts).
   */
  repositoryToken?: string | null;
  /** Which service the repository is on. Unset = found by its host. */
  forge?: ForgeKind | null;
  /** Address of the service's web pages, when the repository's own does not give it. */
  forgeUrl?: string | null;
  /** Rewrite `<workingDir>/.caretaker/project.json` when this project is saved from the GUI. */
  syncProjectFile?: boolean | null;
};

/**
 * Team-shareable project settings carried by `<dir>/.caretaker/project.json`.
 * Personal or secret fields (agents, workingDir, repositoryUrl, token) never go in it.
 */
export type ProjectFileSettings = {
  bootstrapCommands?: string[];
  teardownCommands?: string[];
  dockerImage?: string;
  maxRunSeconds?: number;
  planningEnabled?: boolean;
  reviewEnabled?: boolean;
  sddEnabled?: boolean;
};

/** `GET /api/projects/inspect` response: what a project directory offers the form. */
export type ProjectInspect = {
  /** `origin`, normalised to https; null when not a repo or no origin. */
  remote: string | null;
  projectFile: ProjectFileSettings | null;
  projectFileError?: string;
  /** Inside a git work tree: the project file can only be written there. */
  isRepo: boolean;
  /** Present only when a stored project was named and a file was read. */
  differs?: boolean;
};

/** Voice mode configuration. One OpenAI-compatible base URL and key serve both
 *  transcription and synthesis by default; an optional `ttsEndpoint` /
 *  `ttsApiKey` splits synthesis to a separate host (e.g. a local
 *  openai-edge-tts container for Microsoft Neural voices, which cannot
 *  transcribe). See
 *  docs/superpowers/specs/2026-07-27-voice-edge-tts-backend-design.md */
export type VoiceConfig = {
  /** Master gate. False ⇒ no mic affordance on any surface. */
  enabled: boolean;
  /** OpenAI-compatible base URL, e.g. http://127.0.0.1:8000/v1 */
  endpoint: string;
  /** Encrypted at rest (encrypt() blob, see lib/encryption.ts). */
  apiKey?: string;
  /** Transcription model id, e.g. Systran/faster-whisper-small */
  sttModel: string;
  /** Synthesis model id. Unset ⇒ conversation mode unavailable, dictation still works. */
  ttsModel?: string;
  /** Synthesis endpoint. Unset ⇒ synthesis uses `endpoint` (one server does
   *  both — the Speaches case). Set ⇒ /audio/speech goes here instead, e.g. a
   *  local openai-edge-tts container for Microsoft Neural voices. */
  ttsEndpoint?: string;
  /** Encrypted at rest, like `apiKey`. Only read when `ttsEndpoint` is set —
   *  the transcription key is never sent to a third-party synthesis host. */
  ttsApiKey?: string;
  /** Voice id for the synthesis model, e.g. af_heart */
  ttsVoice?: string;
  /** Playback rate multiplier for synthesis. 1 = the model's natural pace.
   *  Some voices are simply slow: for one sentence, Kokoro's im_nicola produced
   *  43% more audio than Piper's paola. */
  ttsSpeed?: number;
  /** BCP-47 language tag. Unset ⇒ the renderer's navigator.language. */
  lang?: string;
  /** Start the managed local speech container when the web server boots.
   *  Off by default; manual start/stop needs no flag, it is a button. */
  autoStartBackend?: boolean;
  /** Synthesis engine. Unset or 'endpoint' ⇒ POST
   *  <ttsEndpoint ?? endpoint>/audio/speech. 'builtin' ⇒ the in-process Pocket
   *  TTS engine; ttsEndpoint/ttsApiKey are then ignored for synthesis. */
  ttsEngine?: 'endpoint' | 'builtin';
  /** Built-in engine only: Pocket language bundle, e.g. 'italian', 'english'. */
  ttsLanguage?: string;
  /** Transcription engine. Unset or 'endpoint' ⇒ POST <endpoint>/audio/transcriptions
   *  (today). 'builtin' ⇒ in-process Whisper; endpoint/sttModel unused for it. */
  sttEngine?: 'endpoint' | 'builtin';
  /** Built-in transcription only: Whisper size. Unset ⇒ 'base'. */
  sttBuiltinModel?: 'tiny' | 'base' | 'small';
  /** Pronunciation dictionary, keyed by lowercase ISO 639-1 code ('it', 'en', …).
   *  Absent ⇒ the shipped defaults for that language. Present ⇒ replaces them. */
  pronunciation?: Record<string, PronunciationEntry[]>;
  /** Apply the dictionary of the synthesis language before synthesis. */
  pronunciationEnabled?: boolean;
  /** Audio buffered before streamed speech starts playing, and again after a
   *  stall, in milliseconds. Unset ⇒ 500. Raise it if speech stutters (a slow
   *  machine or a slow endpoint); lower it for a quicker start. */
  playbackBufferMs?: number;
};

/** One respelling: `term` (literal, matched whole-word, case-insensitive) is
 *  spoken as `say`. */
export type PronunciationEntry = { term: string; say: string };

/** Memory subsystem configuration — step 1: the session-digest sweep daemon
 *  (web-server scheduler only). Unset ⇒ subsystem off, zero cost.
 *  See docs/superpowers/specs/2026-08-24-memory-daemon-step1-design.md */
export type MemoryConfig = {
  /** Agent whose identity (systemPrompt + provider + model) runs the
   *  summarize calls — every provider type works, claude-code included,
   *  because the sweep launches through the harness loop. Calls are always
   *  fresh one-shot conversations, never the agent's live sessions. A lean
   *  dedicated agent (no plugins, short systemPrompt) keeps calls cheap. */
  agentId: string;
  /** Minimum minutes between sweeps. Default 5. */
  sweepMinutes?: number;
  /** Per-session debounce: summarize only when at least this many new
   *  messages accumulated since the cursor. Default 4. */
  minNewMessages?: number;
};

/** When a long conversation is compacted: `value` is a percentage of the model's
 *  context window, or a number of tokens. A percentage of a window that is not
 *  known does nothing. */
export type CompactionSetting = { mode: 'percent' | 'tokens'; value: number } | { mode: 'off' };

/** Supervisor: a second model that answers the "Ask" confirmations of chats,
 *  autonomous tasks and scheduled services in the user's place. Unset ⇒ off for every agent that does not turn it on. */
export type SupervisorConfig = {
  /** For the agents that have not chosen (`AgentConfig.supervisor`). */
  enabled?: boolean;
  /** The same for autonomous tasks, where what it does not allow is refused. */
  tasks?: boolean;
  /** The same for scheduled services (heartbeat, Telegram, email triage). */
  services?: boolean;
  /** Agent whose model and instructions judge. Unset ⇒ the supervised agent's
   *  own model, without its instructions nor its conversation. */
  agentId?: string;
  /** The user's own rules, in their words. */
  rules?: string;
};

/** A call the supervisor approved, and why. */
export type SupervisedCall = { tool: string; reason: string };

/** Desktop assistant (Electron desktop app only). Unset or blank `agentId`
 *  ⇒ feature off: no global shortcut registered, `--assistant` ignored.
 *  See docs/superpowers/specs/2026-11-07-desktop-assistant-design.md */
export type DesktopAssistantConfig = {
  /** Agent that answers the shortcut / `--assistant` launch. */
  agentId: string;
  /** Electron accelerator, e.g. "CommandOrControl+Shift+Space". */
  shortcut: string;
};

/** A pull request (GitLab: merge request) as its site last showed it. */
export interface RequestNow {
  state: 'open' | 'merged' | 'closed';
  /** Where it goes now: on the site it can be changed. */
  base: string;
  /** Its last commit, '' when the site does not say. */
  head: string;
  /** null: there are none. `unknown`: this sign-in may not read them. Failed
   *  only when all have ended. */
  checks: 'running' | 'passed' | 'failed' | 'unknown' | null;
  /** The failed ones by name. */
  failed: string[];
  conflicts: boolean;
  /** Ids of the comments its task has not been sent, the oldest first. Only of
   *  people who may write to the repository. */
  comments?: string[];
}

/** Why a conversation took the floor without a message of the user. */
export type WakeEvent =
  /** `pull`: merged on the site, so the project's own checkout does not have it yet.
   *  `request`: it has one open, which gets the new commits by itself. */
  | { kind: 'task'; id: string; title: string; status: 'done' | 'merged' | 'blocked' | 'paused'; reason?: string; pull?: true; request?: true }
  /** Of a task, its pull request: what stands in its way. `failed`: the checks by name. */
  | { kind: 'request'; id: string; title: string; service: ForgeKind; url: string; status: 'checks' | 'conflicts' | 'closed' | 'comments'; failed?: string[] }
  | { kind: 'timer'; note: string };

/** A wake-up its agent asked for. */
export type PendingWake = { id: string; at: string; note: string };

export type CaretakerConfig = {
  port: number;
  providers: ProviderConfig[];
  scheduler?: {
    tasks: ServiceConfig[];
  };
  projects?: ProjectConfig[];
  voice?: VoiceConfig;
  memory?: MemoryConfig;
  desktopAssistant?: DesktopAssistantConfig;
  /** The port the desktop app's web server takes at its next start, so that
   *  something in front of it (`tailscale serve`, a proxy) can name it.
   *  Unset: a free one at every start. */
  desktopPort?: number;
  supervisor?: SupervisorConfig;
  /** When long conversations are compacted. Unset: at 40% of the model's window. */
  compaction?: CompactionSetting;
  /** Chats that start tasks: how many cycles of those tasks run together. Default 2. */
  coordinator?: { maxCycles?: number };
  /** false disables the release check (no network call). Default on. */
  updateCheck?: boolean;
  /** System notifications from the web and desktop chat. Default off. */
  notifications?: boolean;
  /** What happens to conversations without a message for `days`, the pinned ones
   *  apart. Unset: nothing. Applied by the web server (`cli/web/chat_retention.ts`). */
  chatRetention?: { days: number; action: 'archive' | 'delete' };
  /** Language of the GUI, e.g. 'it'. Unset, or one the GUI does not have: English. */
  language?: string;
  /** Colours of the web GUI and the desktop app. Unset: the system's. */
  theme?: 'light' | 'dark';
};



export type PluginManifestKind = 'cc-marketplace' | 'cc-plugin' | 'caretaker-plugin' | 'skill-glob';

/** What a plugin page may read or do; the user approves the list.
 *  `read:~/<path>` and `write:~/<path>` give it one file or folder of the
 *  user's home; `write` includes reading. */
export type ExtensionPermission =
  | 'session:state'
  | 'session:instructions'
  | `read:~/${string}`
  | `write:~/${string}`;

/** The places of the UI a plugin page can fill. */
export type PluginPagePoint = 'ui.backdrop' | 'ui.view' | 'ui.panel';

/** A page of a plugin, shown in an isolated iframe. */
export type PluginPageSpec = {
  point: PluginPagePoint;
  /** Unique among the plugin's pages. */
  id: string;
  /** JavaScript module, relative to the plugin root. */
  entry: string;
  permissions: ExtensionPermission[];
  /** Its entry in caretaker's menu (`ui.view`), or the title of its section (`ui.panel`). */
  label?: string;
  /** Of a `ui.panel`, in pixels. */
  height?: number;
};

/** A menu in the chat's panel (`ui.composer`): caretaker draws it, the page
 *  gives its options and hears what is chosen. */
export type PluginSelectSpec = {
  id: string;
  label: string;
  /** Id of the page it belongs to. */
  page: string;
  /** Whose last choice a new session starts with: `agent` (unset) = the last
   *  one made with the same agent, `all` = with any agent. */
  remember?: 'agent' | 'all';
};

/** A tool the agent can call (`agent.tool`); the call goes to the page. */
export type PluginToolSpec = {
  id: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
  page: string;
};

/** A plugin's `.caretaker-plugin/extensions.json`, validated. */
export type PluginExtensions = {
  /** Libraries caretaker supplies to the plugin's pages, name -> version. */
  requirements: Record<string, string>;
  pages: PluginPageSpec[];
  selects: PluginSelectSpec[];
  tools: PluginToolSpec[];
  /** All the user is asked to approve: what the pages ask for, plus
   *  `agent:tool` when there are tools. */
  permissions: string[];
  /** Entries that were skipped, for the plugin's author. */
  warnings: string[];
  /** Why none of the extensions can load. */
  blocked?: string;
};

/** A plugin source — a fetchable place that contains one or more plugins
 *  (discovered via the manifest layer). `git` sources are cached under
 *  `$CARETAKER_HOME/plugin-cache/<id>`; `path` sources read directly from the
 *  given absolute directory. */
export type PluginSource = {
  id: string;
  kind: 'git' | 'path';
  /** Git URL or absolute filesystem path. */
  url: string;
  /** Optional git ref (branch / tag / sha). Defaults to the remote's HEAD. */
  ref?: string | null;
  /** Encrypted auth token for private git repos (encrypt() blob, see lib/encryption.ts). */
  authToken?: string | null;
  /** When true, the source is refreshed on app start. */
  refreshOnStart?: boolean;
  /** ISO timestamp of the last successful or failed fetch. */
  lastFetchedAt?: string | null;
  /** Last fetch error message; null when the last fetch succeeded. */
  lastFetchError?: string | null;
  /** Last resolved git sha; null for path sources or after a failed fetch. */
  lastFetchSha?: string | null;
};

/** A plugin record persisted in plugins.json — the result of the manifest
 *  layer's discovery, indexed and tied back to its source. The agent's
 *  `plugins` list references entries here by `name` to activate them.
 *  The transient discovery type (without id/sourceId) lives in
 *  src/plugins/types.ts. */
export type PluginRecord = {
  id: string;
  sourceId: string;
  name: string;
  description: string | null;
  manifestKind: PluginManifestKind;
  /** Path inside the source root (never traverses outside). */
  relPath: string;
  rawManifest: unknown;
  /** MCP server specs declared by the plugin manifest. Each entry produces
   *  one McpServerConfig row tagged with this plugin's id at sync time. */
  mcpServers?: Record<string, McpServerSpec>;
  /** Sub-agents declared under `agents/*.md`, keyed by filename basename
   *  (without the .md extension). Each entry produces one AgentConfig row
   *  tagged with this plugin's id at sync time. */
  agents?: Record<string, AgentSpec>;
  /** Slash commands declared under `commands/*.md`, keyed by filename
   *  basename. Available to agents whose `plugins` list includes this
   *  plugin's name. Resolved at chat time, never synced into a separate
   *  store — the plugin record is the source of truth. */
  commands?: Record<string, CommandSpec>;
  /** Skills exposed by this plugin, keyed by scoped name. For skill-glob
   *  the plugin itself is one skill; for cc-plugin / cc-marketplace it's
   *  one entry per `**\/SKILL.md` file inside the plugin root.
   *  `list_skills` enumerates these flat across all active plugins. */
  skills?: Record<string, SkillSpec>;
  /** What the plugin adds to caretaker itself (see plugins/extensions.ts). */
  extensions?: PluginExtensions;
  /** Set when the user turned the extensions on: the permissions they saw and
   *  approved. A refresh that asks for more stops them until approved again. */
  approvedPermissions?: string[];
};

/** On-disk shape of plugins.json. */
export type PluginsFile = {
  sources: PluginSource[];
  plugins: PluginRecord[];
};

/** Wire transport for an MCP server. */
export type McpTransport = 'stdio' | 'http';

/** Plugin-manifest declaration of an MCP server (claude-code's `mcpServers`
 *  record shape, value side). The plugin source manager converts each entry
 *  into a fully-fledged McpServerConfig at refresh time. */
export type McpServerSpec =
  | { command: string; args?: string[]; env?: Record<string, string> }
  | { url: string; headers?: Record<string, string> };

/** Plugin-manifest declaration of a single skill (`<plugin-root>/.../SKILL.md`,
 *  Markdown with optional YAML frontmatter). One spec per file — a cc-plugin
 *  pack like superpowers contributes N specs (one per `skills/<name>/SKILL.md`),
 *  not one. Resolved at refresh time and persisted on `PluginRecord.skills`;
 *  `read_skill` reads the body lazily from `<pluginRoot>/<relPath>`. */
export type SkillSpec = {
  /** Frontmatter `name`, fallback to the basename of the directory that
   *  contains SKILL.md (or the plugin's name when SKILL.md sits at the
   *  plugin root). */
  name: string;
  /** Frontmatter `description`, optional. Surfaced in `list_skills`. */
  description?: string;
  /** Path of the SKILL.md file relative to the plugin's root, e.g.
   *  `skills/brainstorming/SKILL.md` for a cc-plugin pack, or `SKILL.md`
   *  for a skill-glob plugin whose own root is the skill. */
  relPath: string;
};

/** One entry of the `/` menu of a chat box: a slash command or a skill of the
 *  agent's active plugins, or a command an ACP agent advertises. */
export type SlashEntry = {
  kind: 'command' | 'skill';
  name: string;
  description?: string;
  argumentHint?: string;
  /** The plugin it comes from; for an ACP agent, the provider's name. */
  source: string;
};

/** Plugin-manifest declaration of a slash command (`<plugin-root>/commands/<name>.md`,
 *  Markdown with YAML frontmatter). The body is a prompt template; `$1`,
 *  `$2`, …, `$ARGUMENTS` are substituted from the user's invocation at chat
 *  time. The expanded text becomes the user message sent to the model. */
export type CommandSpec = {
  /** Frontmatter `description`, optional. Surfaced in `/help`-style listings. */
  description?: string;
  /** Frontmatter `argument-hint`, optional. A free-text placeholder shown to
   *  the user (e.g. `<system-dir> <target-vision>`). Not validated. */
  argumentHint?: string;
  /** Markdown body with `$N` / `$ARGUMENTS` placeholders. */
  body: string;
};

/** Plugin-manifest declaration of a sub-agent (`<plugin-root>/agents/<name>.md`,
 *  Markdown with YAML frontmatter). The body becomes the system prompt; the
 *  frontmatter contributes name/description/model. We deliberately ignore
 *  the frontmatter `tools:` field at sync time — its vocabulary is
 *  Anthropic's (Read, Bash, …) and does not match ours. The user wires
 *  allowedTools via the agent form after the row is materialized. */
export type AgentSpec = {
  /** Frontmatter `name`, falls back to the filename's basename. */
  name: string;
  /** Frontmatter `description`, may be undefined. */
  description?: string;
  /** Frontmatter `model`, used as the AgentConfig.model literal. May be
   *  undefined — the user fills it in via the form. */
  model?: string;
  /** Markdown body below the frontmatter, used as the AgentConfig.systemPrompt. */
  systemPrompt: string;
};

/** A configured MCP server the agent can connect to. Tools discovered from
 *  the server are exposed in the registry as `mcp__<id>__<toolName>`. */
export type McpServerConfig = {
  id: string;
  /** Human-friendly label shown in the TUI. */
  name: string;
  transport: McpTransport;
  /** Disabled servers are kept on disk but skipped at connect time. */
  enabled: boolean;
  // ─── stdio transport ────────────────────────────────────────────────
  /** Executable to spawn (stdio transport). */
  command?: string;
  /** Args passed to the spawned executable. */
  args?: string[];
  /** Extra env vars merged on top of getDefaultEnvironment(). */
  env?: Record<string, string>;
  // ─── http transport ─────────────────────────────────────────────────
  /** Streamable HTTP endpoint URL. */
  url?: string;
  /** HTTP request headers. Values that look like encrypt() blobs are
   *  decrypted at connect time; freshly-set values are encrypted on save.
   *  Auth tokens belong here (e.g. `Authorization: Bearer …`). */
  headers?: Record<string, string>;
  /** OAuth state for an http MCP server, AES-256-GCM encrypted at rest:
   *  a single encrypted JSON blob of { clientInformation, tokens }. The PKCE
   *  code verifier is transient and never stored here. */
  oauthState?: string;
  /** Transient property indicating if valid OAuth tokens are stored in the state.
   *  Computed on the server side to avoid sending decryption keys/logic to client. */
  hasMcpTokens?: boolean;
  /** ISO timestamp of the last successful or failed connect. */
  lastConnectedAt?: string | null;
  /** Last connect error message; null when the last connect succeeded. */
  lastConnectError?: string | null;
  // ─── plugin-managed origin ──────────────────────────────────────────
  /** PluginRecord.id this server was derived from. Set on rows synthesized
   *  from a plugin manifest's `mcpServers` field. Edit/delete are blocked
   *  in the TUI for managed rows; toggling `enabled` stays available. The
   *  row is removed automatically when the source plugin disappears. */
  pluginId?: string;
  /** The key used inside the plugin manifest's `mcpServers` record. The
   *  pair (pluginId, pluginScopedName) is the dedupe key during sync. */
  pluginScopedName?: string;
};

/** On-disk shape of mcp.json. */
export type McpServersFile = {
  servers: McpServerConfig[];
};

export type AgentConfig = {
  id: string;
  name: string;
  systemPrompt: string;
  provider: string;
  model: string;
  allowedTools: string[];
  /** Subset of allowedTools that require an explicit user confirmation
   *  before each invocation. Persisted as a parallel set so the existing
   *  `allowedTools` semantics stay intact for older agents on disk. */
  confirmTools?: string[];
  /** Names of plugins (referencing PluginConfig.name in plugins.json) whose
   *  SKILL.md files are exposed as on-demand list_skills/read_skill tools. */
  plugins?: string[];
  /** IDs of MCP servers (referencing McpServerConfig.id in mcp.json) whose
   *  tools/list output is registered as `mcp__<id>__<toolName>` callable
   *  tools for this agent. Disabled servers are silently skipped. */
  mcpServers?: string[];
  /** claude-code providers only: Claude Code permission mode passed as
   *  --permission-mode. Unset = detect from ~/.claude/settings.json
   *  permissions.defaultMode, falling back to 'acceptEdits'. Unattended
   *  runs (scheduler/tasks) force 'bypassPermissions' regardless. */
  permissionMode?: string;
  /** acp providers only: pin the agent to one of its own permission modes
   *  (session/set_mode) at session start, e.g. 'acceptEdits' or
   *  'bypassPermissions' for claude-agent-acp. Unknown modes are ignored
   *  with a warning. Autonomous task runs ignore this field. */
  acpMode?: string;
  /** The reasoning level of the runs that were given none, as the provider names
   *  it: tasks, services, `run`, and the chats where none was chosen. Unset =
   *  automatic. Kept when the model in use does not have it. */
  reasoning?: string;
  /** claude-code providers only: when true, the per-run MCP config is passed
   *  with --strict-mcp-config so ONLY caretaker's servers are used. Default
   *  (unset/false) merges the user's native ~/.claude MCP servers with
   *  caretaker's — e.g. so a `caretaker mcp` stdio server in ~/.claude is
   *  available in chat. Applies uniformly, autonomous task runs included. */
  strictMcp?: boolean;
  /** This agent's own choices about its supervisor; each one unset ⇒ the general
   *  one (`CaretakerConfig.supervisor`). `agentId: ''` ⇒ its own model. */
  supervisor?: { enabled?: boolean; tasks?: boolean; services?: boolean; agentId?: string };
  /** The shell commands of its conversations run in a Docker container, one each.
   *  Native agents, web and desktop; refused elsewhere rather than run on the
   *  host. `image`: a name or a Dockerfile, as in a project, whose own image goes
   *  first. `network` unset ⇒ on. Autonomous tasks follow their project instead. */
  chatDocker?: { enabled?: boolean; image?: string; network?: boolean };
  /** When this agent's conversations are compacted. Unset: the general setting.
   *  Native agents only: the external ones do it by themselves. */
  compaction?: CompactionSetting;
  // ─── plugin-managed origin ──────────────────────────────────────────
  /** PluginRecord.id this agent was derived from. Set on rows synthesized
   *  from a plugin manifest's `agents/*.md` files. Re-sync rewrites
   *  `name` and `systemPrompt` (manifest-owned) but preserves every
   *  other user-controlled field. The row is removed when the source
   *  plugin disappears. */
  pluginId?: string;
  /** Filename-derived scoped name (e.g. `security-auditor` for
   *  `agents/security-auditor.md`). The pair (pluginId, pluginScopedName)
   *  is the dedupe key during sync. */
  pluginScopedName?: string;
  maxTurns: number;
  /** The agent's own folder: its files (`@` references of the system prompt),
   *  reachable by its tools wherever it works, and the default working directory.
   *  Empty/undefined → process.cwd() (legacy behavior). Validated as
   *  absolute by the agent form. */
  workingDir?: string;
};
