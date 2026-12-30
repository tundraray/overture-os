import { z } from 'zod';

import {
  TaskStatusSchema,
  ToolCallStateSchema,
  type FormAnswers,
} from '@overture-os/contracts';
import type { StepContext, Task } from '@overture-os/runtime';

import type { CallState } from '../../session/call-state';
import type { CallRecord } from '../../session/history';
import { callIdOf } from '../../session/history-entries';
import { ConfirmationResolutionSchema } from '../../session/task-tree';
import { agentOwner } from '../agent-state';
import type { BaseAgent } from '../base-agent';

const { completed, waiting } = TaskStatusSchema.enum;
const { sending, awaiting_confirmation: awaitingConfirmation } =
  ToolCallStateSchema.enum;

/** The input of a confirmation question as a step needs it back: which call it is about and what was shown. */
const CardSchema = z.object({
  payload: z
    .object({
      callId: z.string(),
      tool: z.string(),
      server: z.string().nullable(),
      args: z.unknown(),
      content: z.unknown(),
    })
    .loose(),
});

/** The user's decision on one call, read from the answered question. */
export interface CardDecision {
  readonly callId: string;
  readonly approve: boolean;
  readonly args?: unknown;
  /** The approval also allows the call's pair in the conversation. */
  readonly allowInConversation: boolean;
  /** `content` of the question's input, handed to the tool. */
  readonly confirmed?: unknown;
  /** The user's answers to a question card, handed to the tool. */
  readonly answers?: FormAnswers;
  /** What the user said with a refusal. */
  readonly comment?: string;
}

/** The decision of an answered question: the answer from its result, what was shown from its input. */
export function decisionOf(
  question: Pick<Task, 'input' | 'result'>,
): CardDecision {
  const { callId, content } = CardSchema.parse(question.input).payload;
  const { approve, args, allowInConversation, answers, comment } =
    ConfirmationResolutionSchema.parse(question.result);
  return {
    callId,
    approve,
    allowInConversation: allowInConversation === true,
    ...(args === undefined ? {} : { args }),
    ...(content === undefined ? {} : { confirmed: content }),
    ...(answers === undefined ? {} : { answers }),
    ...(comment === undefined ? {} : { comment }),
  };
}

/** A call without a result whose card does not hold the agent, with how the card stands. */
export type ParkedCall = { readonly call: CallState } & (
  | { readonly card: 'open' }
  | { readonly card: 'decided'; readonly decision: CardDecision }
  /** The question ended without an answer: the call closes «interrupted». */
  | { readonly card: 'dropped' }
);

type DecidedCall = Extract<ParkedCall, { readonly card: 'decided' }>;

/** The user has answered the call's card, and the call is not finished yet. */
export function isDecided(parked: ParkedCall): parked is DecidedCall {
  return parked.card === 'decided';
}

/**
 * A parked call from its own records and the question of its card: the answer that made it may be compacted away, so the
 * card's entry stands for the answer's place.
 */
function parkedCall(
  records: readonly CallRecord[],
  question: Task,
): ParkedCall {
  const { callId, tool, server, args } = CardSchema.parse(
    question.input,
  ).payload;
  const sent = records.find((record) => record.kind === 'tool_sent')?.content;
  const call: CallState = {
    callId,
    origin: { kind: 'model' },
    answerSeq: Math.min(...records.map(({ seq }) => seq)),
    position: 0,
    tool,
    server,
    args: sent?.args ?? args,
    state: sent === undefined ? awaitingConfirmation : sending,
    sentAt: sent?.startedAt ?? null,
    delegation: null,
    result: null,
  };
  switch (question.status) {
    case waiting:
      return { call, card: 'open' };
    case completed:
      return { call, card: 'decided', decision: decisionOf(question) };
    default:
      return { call, card: 'dropped' };
  }
}

/** The parked calls of the agent in the order of their cards, whatever was compacted since. */
export async function readParkedCalls(
  agent: Pick<BaseAgent, 'tasks'> & {
    readonly history: Pick<BaseAgent['history'], 'unansweredCards'>;
  },
  ctx: Pick<StepContext, 'taskId' | 'ownerId'>,
): Promise<ParkedCall[]> {
  const records = await agent.history.unansweredCards(ctx.taskId);
  const cards = new Map(
    records.flatMap(({ kind, content }) =>
      kind === 'tool_confirmation'
        ? [[content.callId, content.questionId] as const]
        : [],
    ),
  );
  return Promise.all(
    [...cards].map(async ([callId, questionId]) =>
      parkedCall(
        records.filter(({ content }) => callIdOf(content) === callId),
        await agent.tasks.get(questionId, agentOwner(ctx)),
      ),
    ),
  );
}
