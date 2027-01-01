// Public API barrel for embedding the harness in external consumers
// (the VSCode extension, future desktop app, tests). Internal modules
// keep importing their specific files; only this barrel is part of the
// stable surface exposed via `caretaker-cli/harness`.

export { run } from './loop.js';
export { ConfirmGateState } from './confirm_gate.js';
export { canBeSupervised, supervisorOn, supervisorStatus } from './supervisor/chat.js';
export { onReadiness } from './supervisor/standby.js';
export { MessageQueue, chatInputRecord, queuedTaker } from './message_queue.js';
export type { ChatInput } from './message_queue.js';
export { refreshAgentRuntime } from './agent_refresh.js';
export type { AgentRefresh } from './agent_refresh.js';
export type { RunOptions, RunCallbacks, RunResult, ConfirmDecision, ToolDraft, CompactionState } from './loop.js';
export { contextWindow } from './context_window.js';
export { agentWindows, compactionStatus, type CompactionStatus } from './compaction.js';

export {
  resolveAgentTools,
  pickerToolNames,
  ToolRegistry,
  registerBuiltins,
  toOpenAiTool,
} from './tools/index.js';
export type {
  Tool,
  ToolContext,
  ToolResult,
  ConfirmGate,
  OpenAiFunctionTool,
} from './tools/index.js';

export { listSlashEntries, expandSlashInput } from '../commands/slash.js';
export { onAcpCommands } from './acp_commands.js';
export { modelReasoning, onReasoningChange, reasoningChanged, reasoningMenu, type ReasoningMenu } from './reasoning.js';

export { tools } from './tools/instance.js';

export { fetchOpenAiStyleModels, fetchProviderModels } from './models.js';
export type { ModelsResult } from './models.js';
