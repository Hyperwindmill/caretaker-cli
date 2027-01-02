// What the supervisor is told about the run it judges: which kind it is, and how
// git is set up there. It comes from caretaker and from the repository at that
// moment, never from the agent, so the supervisor can rely on it.

import { gitHead, type GitHead } from '../../lib/task_git.js';

type Worktree = { path: string; branch: string };

export type RunInfo =
  | { kind: 'editor' | 'heartbeat' | 'triage' | 'telegram' }
  /** `tasks`: it starts autonomous tasks instead of doing the work itself. */
  | { kind: 'chat'; tasks?: boolean; worktree?: Worktree }
  | { kind: 'task'; role: 'planner' | 'developer' | 'reviewer'; worktree?: Worktree };

const NOBODY =
  'Nobody is there to answer: "ask" refuses the call, and the agent is told your reason. In doubt it is still "ask", but not only because you cannot check something that is stated here.';

const ROLES = {
  planner: 'The agent is the planner: it studies the project and writes the plan, and changes no code.',
  developer: 'The agent is the developer: it does the work of the task.',
  reviewer: 'The agent is the reviewer: it checks the work another agent did, by reading it and running its checks.',
};

function kindOf(run: RunInfo): string {
  switch (run.kind) {
    case 'chat':
      return run.tasks
        ? 'A chat with the user that coordinates: its agent starts and follows autonomous tasks, which do the work, and changes nothing itself. "ask" shows the user a card.'
        : 'A chat with the user. "ask" shows the user a card.';
    case 'editor':
      return 'A chat with the user in a code editor. "ask" shows the user a card.';
    case 'heartbeat':
      return `A scheduled service: the agent carries out the instructions of the service at set times. ${NOBODY}`;
    case 'triage':
      return `A scheduled service that reads the unread mail and writes a report on it. ${NOBODY}`;
    case 'telegram':
      return `A Telegram chat, which others than the user may write in. ${NOBODY}`;
    case 'task':
      return `An autonomous task: the agent works alone, in cycles, towards the objective of the task. ${ROLES[run.role]} ${NOBODY}`;
  }
}

/** Names come from titles and from the agent: quoted, and unable to close a tag. */
const quoted = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c');

function gitOf(run: RunInfo, head: GitHead | null, guardedDir?: string): string[] {
  const worktree = 'worktree' in run ? run.worktree : undefined;
  if (!head) return ['The working directory is not in a git repository.'];
  const now = head.branch
    ? `Branch checked out in the working directory now: ${quoted(head.branch)}.`
    : 'No branch is checked out in the working directory now (detached HEAD).';
  if (!worktree) return [now];
  const own = run.kind === 'task' ? 'task' : 'conversation';
  return [
    `The working directory is in a git worktree that caretaker made for this ${own} alone: ${quoted(worktree.path)}, on a branch of its own, ${quoted(worktree.branch)}.${guardedDir ? ` The user's own checkout is another folder, ${quoted(guardedDir)}.` : ''}`,
    head.branch === worktree.branch ? `That branch is the one checked out now, so HEAD means that branch: "git push origin HEAD" would send it and no other.` : `${now} It is not the branch of this ${own}.`,
    `A commit made there stays on that branch: it changes neither the user's checkout nor any other branch, and the user decides later whether to merge it.${run.kind === 'task' ? ' caretaker itself commits everything in the worktree at the end of every cycle.' : ''}`,
    'Other branches, remotes and the rest of the repository are shared with the user: the worktree does not protect them.',
  ];
}

export const describeRun = (run: RunInfo, head: GitHead | null, guardedDir?: string): string =>
  [kindOf(run), ...gitOf(run, head, guardedDir)].join('\n');

/** The same, with the branch as it is now. */
export const runText = async (run: RunInfo, workingDir: string, guardedDir?: string): Promise<string> =>
  describeRun(run, workingDir ? await gitHead(workingDir).catch(() => null) : null, guardedDir);
