// The life of a Caretaker task: its statuses, who works on it in each one, and the rules that
// move it from one to the next. Data and pure functions only, so an executor, an orchestrator and
// a page can all decide the same way.
//
// Plain ES module with no imports, so a page can ship it as is (the caretaker-tasks board does).

/**
 * @typedef {'draft' | 'planning' | 'active' | 'reviewing' | 'paused' | 'blocked' | 'done'} TaskStatus
 * @typedef {'pending' | 'in_progress' | 'done' | 'skipped'} ChecklistStatus
 * @typedef {'planner' | 'developer' | 'reviewer'} CycleRole
 * @typedef {'chat' | 'heartbeat' | 'heartbeat_live' | 'system' | 'block' | 'tool_call' | 'yield' | 'review' | 'plan' | 'cycle'} MessageType
 * @typedef {'running' | 'handoff' | 'completed' | 'blocked' | 'plan' | 'review-pass' | 'review-changes' | 'aborted' | 'failed'} CycleOutcome
 */

/** @type {TaskStatus[]} */
export const TASK_STATUSES = ['draft', 'planning', 'active', 'reviewing', 'paused', 'blocked', 'done'];

/** @type {ChecklistStatus[]} */
export const CHECKLIST_STATUSES = ['pending', 'in_progress', 'done', 'skipped'];

/** @type {CycleRole[]} */
export const CYCLE_ROLES = ['developer', 'planner', 'reviewer'];

/** The `messageType` of a task message. `chat`, `plan` and `review` are what agents read back. */
/** @type {MessageType[]} */
export const MESSAGE_TYPES = ['chat', 'heartbeat', 'heartbeat_live', 'system', 'block', 'tool_call', 'yield', 'review', 'plan', 'cycle'];

/** How a cycle ended; `running` while it runs. */
/** @type {CycleOutcome[]} */
export const CYCLE_OUTCOMES = ['running', 'handoff', 'completed', 'blocked', 'plan', 'review-pass', 'review-changes', 'aborted', 'failed'];

/** Who works on a task, by its status. A task in any other status runs no cycle. */
export const ROLES = /** @type {const} */ ({ planning: 'planner', active: 'developer', reviewing: 'reviewer' });

/** Requests for changes before a task stops going back to the developer and is blocked. */
export const MAX_REVIEW_ROUNDS = 3;

/**
 * The transitions, as data: `from` status, the `event` that moves it, the `to` status and when
 * it applies. The functions below decide the same; the table is for readers and for executors
 * that want to show or check a move.
 * @type {{ from: TaskStatus | '*', event: string, to: TaskStatus, when?: string }[]}
 */
export const TRANSITIONS = [
  { from: '*', event: 'activate', to: 'planning', when: 'planning is on and the task has no plan message' },
  { from: '*', event: 'activate', to: 'active', when: 'planning is off, or a plan message exists' },
  { from: 'planning', event: 'plan', to: 'active' },
  { from: 'planning', event: 'block', to: 'blocked' },
  { from: 'active', event: 'complete', to: 'reviewing', when: 'the review gate is on' },
  { from: 'active', event: 'complete', to: 'done', when: 'the review gate is off' },
  { from: 'active', event: 'block', to: 'blocked' },
  { from: 'reviewing', event: 'review-pass', to: 'done' },
  { from: 'reviewing', event: 'review-changes', to: 'active', when: `round < ${MAX_REVIEW_ROUNDS}` },
  { from: 'reviewing', event: 'review-changes', to: 'blocked', when: `round >= ${MAX_REVIEW_ROUNDS}` },
  { from: 'reviewing', event: 'review-failed', to: 'blocked', when: 'the review could not run; no round is used' },
  { from: '*', event: 'pause', to: 'paused' },
];

/**
 * Where an activated (or reactivated, unpaused, unblocked) task goes. Derived from the message
 * stream, not from a stored phase: planning until a plan exists.
 * @param {boolean} planningEnabled
 * @param {boolean} hasPlan
 * @returns {'planning' | 'active'}
 */
export function activationPhase(planningEnabled, hasPlan) {
  return planningEnabled && !hasPlan ? 'planning' : 'active';
}

/**
 * Where a task goes when its developer says it is done.
 * @param {boolean} reviewEnabled
 * @returns {'reviewing' | 'done'}
 */
export function completionPhase(reviewEnabled) {
  return reviewEnabled ? 'reviewing' : 'done';
}

/**
 * What a review verdict does to the task. Rounds are counted from the `review` messages, so a
 * task unblocked after the last round comes back at round MAX+1: each unblock grants one more.
 * @param {'pass' | 'changes'} verdict
 * @param {number} round From 1.
 * @returns {'done' | 'reopen' | 'block'}
 */
export function reviewTransition(verdict, round) {
  if (verdict === 'pass') return 'done';
  return round < MAX_REVIEW_ROUNDS ? 'reopen' : 'block';
}

/**
 * The review round as people read it: `2/3` within the automatic rounds, the bare number after.
 * @param {number} round
 * @returns {string}
 */
export function reviewRoundLabel(round) {
  return round <= MAX_REVIEW_ROUNDS ? `${round}/${MAX_REVIEW_ROUNDS}` : String(round);
}

/**
 * The verdict of a review written as text, from its last `REVIEW_RESULT:` line. Fail-safe:
 * anything but an explicit PASS asks for changes.
 * @param {string} text
 * @returns {'pass' | 'changes'}
 */
export function parseReviewVerdict(text) {
  const matches = String(text).match(/REVIEW_RESULT:\s*(PASS|CHANGES_REQUESTED)/gi);
  if (!matches || matches.length === 0) return 'changes';
  return /:\s*PASS/.test(matches[matches.length - 1].toUpperCase()) ? 'pass' : 'changes';
}
