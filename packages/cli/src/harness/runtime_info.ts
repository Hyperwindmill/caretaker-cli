// Per-run static identity block appended to the system prompt. Same idea
// as the sister repo's <runtime-info> tag: tells the model who it is,
// which model + provider it runs against, and where its working directory
// is. Live values (token usage, context window) live in the
// `get_agent_context` builtin so the prompt stays cache-friendly across
// turns.

export function formatRuntimeInfoBlock(input: {
  agentName: string;
  model: string;
  provider: string;
  workingDir: string;
  /** The agent's own folder, when it is not the working directory. */
  agentDir?: string;
  /** Where its shell runs, when not on the host. */
  shell?: string;
}): string {
  const lines = [
    `agent_name: ${input.agentName || '(unnamed)'}`,
    `model: ${input.model || '(unset)'}`,
    `provider: ${input.provider || '(unset)'}`,
    `working_dir: ${input.workingDir}`,
    ...(input.agentDir ? [`agent_dir: ${input.agentDir} (your own files; the file tools reach it by absolute path)`] : []),
    ...(input.shell ? [`shell: ${input.shell}`] : []),
  ];
  return `<runtime-info>\n${lines.join('\n')}\n</runtime-info>`;
}
