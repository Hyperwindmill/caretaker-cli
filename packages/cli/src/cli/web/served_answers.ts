// What caretaker's own tools answered in a conversation. An external agent
// reports each call's result itself, and may put something else there:
// Antigravity 1.3.0 sends its one-line summary of the call, never the answer.
// The cards of tasks and canvases are read from the answer, so it is taken from
// here, where it was given, and not from what the agent says of it.

import { isDeepStrictEqual } from 'node:util';

interface Answer {
  /** `mcp__<server>__<tool>`, as the agent's call is named. */
  name: string;
  args: unknown;
  text: string;
}

/** Answers no call has taken yet: some never are, when a run is stopped. */
const MAX_WAITING = 50;
const waiting = new Map<string, Answer[]>();

/** Only while a run listens: nobody else takes them. */
export function noteAnswer(sessionId: string, name: string, args: unknown, text: string): void {
  const answers = waiting.get(sessionId);
  if (!answers) return;
  answers.push({ name, args, text });
  if (answers.length > MAX_WAITING) answers.shift();
}

export interface ServedAnswers {
  /** The answer to this very call, once; undefined when none was given. */
  take: (name: string, args: unknown) => string | undefined;
  close: () => void;
}

/** Listen for one run of a conversation. */
export function servedAnswers(sessionId: string): ServedAnswers {
  const answers: Answer[] = [];
  waiting.set(sessionId, answers);
  return {
    take: (name, args) => {
      // The arguments too: two calls of one tool may be open together.
      const i = answers.findIndex((a) => a.name === name && isDeepStrictEqual(a.args, args));
      return i < 0 ? undefined : answers.splice(i, 1)[0]!.text;
    },
    close: () => {
      if (waiting.get(sessionId) === answers) waiting.delete(sessionId);
    },
  };
}
