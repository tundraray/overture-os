import type { NewHistoryEntry } from '../../session/history';
import type { BaseAgent } from '../base-agent';
import { type MessageMarks, messageMarksOf } from './offered-tools';

// turn-context KD-4, AC-03.3, AC-03.6, AC-03.7, Invariant 1. Catches: plan mode applied to a subagent's step, kept
// after the approved order of steps, or lost after a rejection; a message without the mark read as plan mode; the marks
// of the previous message taken for the turn the delivered one starts.
const ROOT = 'root-1';
const SUBAGENT = 'agent-2';

function agentWith(
  plan: boolean,
  approved: boolean,
): Pick<BaseAgent, 'history' | 'messageRows'> {
  const history = {
    lastMessage: () =>
      Promise.resolve({
        kind: 'user_message',
        content: {
          text: 'create a task',
          tools: plan ? [{ kind: 'plan' }] : [],
          schedule: null,
          sentAt: null,
          files: [],
        },
      }),
  };
  const messageRows = {
    succeededSinceLastMessage: () => Promise.resolve(approved),
  };
  return { history, messageRows } as unknown as Pick<
    BaseAgent,
    'history' | 'messageRows'
  >;
}

/** The user's message a step delivers and has not written yet. */
const DELIVERED: NewHistoryEntry = {
  kind: 'user_message',
  content: {
    text: 'and another one',
    tools: [{ kind: 'plan' }],
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
  },
};

describe('plan mode of a step', () => {
  it.each<
    [
      string,
      boolean,
      boolean,
      string,
      MessageMarks,
      (readonly NewHistoryEntry[])?,
    ]
  >([
    [
      'is of the message the step delivers, whatever was approved for the one before',
      false,
      true,
      ROOT,
      { scheduleId: null, planMode: true, awaitsTrainer: false },
      [DELIVERED],
    ],
    [
      'holds in the root step of a marked message without approval',
      true,
      false,
      ROOT,
      { scheduleId: null, planMode: true, awaitsTrainer: false },
    ],
    [
      'ends with an approved order of steps',
      true,
      true,
      ROOT,
      { scheduleId: null, planMode: false, awaitsTrainer: false },
    ],
    [
      'does not apply to a subagent step',
      true,
      false,
      SUBAGENT,
      { scheduleId: null, planMode: false, awaitsTrainer: false },
    ],
    [
      'is off for a message without the mark',
      false,
      false,
      ROOT,
      { scheduleId: null, planMode: false, awaitsTrainer: false },
    ],
  ])('%s', async (_, plan, approved, taskId, expected, delivered = []) => {
    await expect(
      messageMarksOf(
        agentWith(plan, approved),
        { taskId, rootId: ROOT },
        delivered,
      ),
    ).resolves.toEqual(expected);
  });
});
