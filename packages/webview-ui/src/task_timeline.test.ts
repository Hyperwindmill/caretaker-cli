import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from './i18n/index.js';
import { blockedReasonText, taskMessagesToChatItems, type TaskMessage } from './task_timeline.js';

const m = (over: Partial<TaskMessage>): TaskMessage => ({
  id: 1,
  taskId: 'p-1',
  role: 'assistant',
  messageType: 'chat',
  content: '',
  createdAt: '',
  ...over,
});

test('maps a mixed legacy + cycle thread in order without throwing', () => {
  const items = taskMessagesToChatItems([
    m({ messageType: 'heartbeat', content: 'old text' }),
    m({ messageType: 'tool_call', content: 'read_file {"path":"a"}' }),
    m({ messageType: 'cycle', sessionId: 's', sessionAgentId: 'a', cycleRole: 'developer', cycleOutcome: 'running' }),
    m({ messageType: 'chat', role: 'assistant', content: 'handoff' }),
  ]);
  assert.deepEqual(items.map((i) => i.kind), ['assistant', 'tool', 'cycle', 'assistant']);
});

test('a cycle message maps to a card with its session, role and outcome', () => {
  const [item] = taskMessagesToChatItems([
    m({ id: 7, messageType: 'cycle', sessionId: 'sess-7', sessionAgentId: 'ag', cycleRole: 'planner', cycleOutcome: 'plan', agentLabel: 'Planner · m', createdAt: 'T' }),
  ]);
  assert.deepEqual(item, {
    kind: 'cycle',
    sessionId: 'sess-7',
    agentId: 'ag',
    role: 'planner',
    outcome: 'plan',
    label: 'Planner · m',
    createdAt: 'T',
  });
});

test("caretaker's own notes and block reasons are shown in the GUI's language", () => {
  setLanguage('it');
  try {
    const [item] = taskMessagesToChatItems([m({ role: 'assistant', messageType: 'system', content: 'Task archived.', code: 'task.archived' })]);
    assert.equal(item?.kind === 'notice' && item.text, 'Task archiviato.');
    assert.match(blockedReasonText('Review rounds exhausted (3) with findings still outstanding.'), /^Review esaurite \(3\)/);
    assert.equal(blockedReasonText('fatal: not a git repository'), 'fatal: not a git repository');
  } finally {
    setLanguage(undefined);
  }
});

test("a message passed on by a chat shows the user's words and the agent's note apart", () => {
  const items = taskMessagesToChatItems([m({ role: 'user', content: 'both', note: 'the note', ownText: 'my words' })]);
  assert.deepEqual(items.map((i) => [i.kind, 'text' in i ? i.text : 'content' in i && i.content]), [['user', 'my words'], ['assistant', 'the note']]);
});
