import {
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  RUN_CODE_TOOL,
} from '@overture-os/contracts';
import { z } from 'zod';

import type { NewHistoryEntry, UserMessageEntry } from '../../session/history';
import type { Attendance } from '../../tools/tool';
import type { SessionTool } from '../../tools/tool-registry';
import type { BaseAgent } from '../base-agent';
import {
  candidateTools,
  type MessageMarks,
  messageMarksOf,
} from './offered-tools';

// turn-context KD-4, AC-03.3, AC-03.6, AC-03.7, Invariant 1. Catches: plan mode applied to a subagent's step, kept
// after the approved order of steps, or lost after a rejection; a message without the mark read as plan mode; the marks
// of the previous message taken for the turn the delivered one starts.
const ROOT = 'root-1';
const SUBAGENT = 'agent-2';

/** The root's last message in the history. */
const writtenMessage = (plan: boolean): UserMessageEntry => ({
  seq: 5,
  kind: 'user_message',
  createdAt: new Date('2026-12-05T10:00:00.000Z'),
  content: {
    text: 'create a task',
    tools: plan ? [{ kind: 'plan' }] : [],
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
});

function agentWith(
  plan: boolean,
  approved: boolean,
): Pick<BaseAgent, 'history' | 'messageRows'> {
  const history = { lastMessage: () => Promise.resolve(writtenMessage(plan)) };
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
    context: null,
    installationId: null,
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
      { scheduleId: null, planMode: true, awaitsTrainer: false, written: null },
      [DELIVERED],
    ],
    [
      'holds in the root step of a marked message without approval',
      true,
      false,
      ROOT,
      {
        scheduleId: null,
        planMode: true,
        awaitsTrainer: false,
        written: writtenMessage(true),
      },
    ],
    [
      'ends with an approved order of steps',
      true,
      true,
      ROOT,
      {
        scheduleId: null,
        planMode: false,
        awaitsTrainer: false,
        written: writtenMessage(true),
      },
    ],
    [
      'does not apply to a subagent step',
      true,
      false,
      SUBAGENT,
      {
        scheduleId: null,
        planMode: false,
        awaitsTrainer: false,
        written: null,
      },
    ],
    [
      'is off for a message without the mark',
      false,
      false,
      ROOT,
      {
        scheduleId: null,
        planMode: false,
        awaitsTrainer: false,
        written: writtenMessage(false),
      },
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

function mcpTool(name: string, readOnly: boolean): SessionTool {
  return {
    kind: 'external',
    name,
    description: name,
    inputSchema: { type: 'object' },
    mcp: { readOnly },
    serverNote: '',
  } as SessionTool;
}

/** An own tool with its card, if it asks one; `readingAs` is how it reads without the card. */
function ownTool(
  name: string,
  { card, readingAs }: { card?: string; readingAs?: string } = {},
): SessionTool {
  const argsSchema = z.object({});
  return {
    kind: 'own',
    name,
    description: name,
    inputSchema: argsSchema,
    tool: {
      name,
      description: name,
      argsSchema,
      readOnly: card === undefined,
      mode: 'outside',
      execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
      ...(card === undefined
        ? {}
        : {
            confirmation: {
              kind: card,
              editableArgs: false,
              content: () => ({}),
              ...(readingAs === undefined
                ? {}
                : { withoutCard: { description: readingAs, argsSchema } }),
            },
          }),
    },
  };
}

// Red if a training or a read-only operation is told of a tool, or may load one, whose call is always refused.
describe('the candidates leave out what the agent can never call', () => {
  const TOOLS = [
    mcpTool('mcp__logs__search', true),
    mcpTool('mcp__logs__purge', false),
    ownTool('load_tools'),
    ownTool('ask_user', { card: AGENTS_QUESTION_CONFIRMATION }),
    ownTool('connect_server', { card: AGENTS_CONNECT_CONFIRMATION }),
    ownTool(RUN_CODE_TOOL, { card: 'code', readingAs: 'only reads' }),
  ];

  it.each<
    [
      string,
      { attendance: Attendance; procedureReadOnly?: true },
      readonly string[],
    ]
  >([
    [
      'the user is there: every tool',
      { attendance: { kind: 'user' } },
      TOOLS.map((tool) => tool.description),
    ],
    [
      'nobody ever attends: no card only the user answers',
      { attendance: { kind: 'nobody' } },
      ['mcp__logs__search', 'mcp__logs__purge', 'load_tools', RUN_CODE_TOOL],
    ],
    [
      'a read-only operation: what reads, the code in its reading form',
      { attendance: { kind: 'nobody' }, procedureReadOnly: true },
      ['mcp__logs__search', 'load_tools', 'only reads'],
    ],
  ])('%s', (_, caller, descriptions) => {
    expect(
      candidateTools(TOOLS, caller).map((tool) => tool.description),
    ).toEqual(descriptions);
  });
});
