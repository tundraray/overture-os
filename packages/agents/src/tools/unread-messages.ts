import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import {
  AgentMessageKindSchema,
  ASSISTANT_TASK_TYPE,
  ScheduleMarkSchema,
} from '@overture-os/contracts';
import { RuntimeTasksRepository } from '@overture-os/db';
import { Inbox, type StepMessage } from '@overture-os/runtime';

import type { ToolCaller } from './tool';

const { user_message: userMessage, agent_message: agentMessage } =
  AgentMessageKindSchema.enum;

/** The marks of a queued user's message that say whose words it holds. */
const MessageMarksSchema = z.object({
  schedule: ScheduleMarkSchema.optional(),
  fromAssistant: z.literal(true).optional(),
});

/** What the model reads for an external change that was not sent. */
export const UNREAD_MESSAGE_REFUSAL = {
  kind: 'refused',
  reason: 'unread_message',
  text:
    'Not done: a new message for you arrived before this call was sent. ' +
    'Read the message first, then decide whether the call is still needed.',
} as const;

/**
 * Whether the messages waiting in an agent's queue hold its external changes: words the assistant passed on do in any
 * conversation, in the assistant's own one also the user's and the parent agent's messages. `inAssistant` — the agent
 * works in the assistant's conversation.
 */
export function holdsExternalChange({
  inAssistant,
  waiting,
}: {
  readonly inAssistant: boolean;
  readonly waiting: readonly Pick<StepMessage, 'kind' | 'payload'>[];
}): boolean {
  return waiting.some(({ kind, payload }) => {
    if (kind === agentMessage) return inAssistant;
    if (kind !== userMessage) return false;
    const { schedule, fromAssistant } = MessageMarksSchema.parse(payload);
    return fromAssistant === true || (inAssistant && schedule === undefined);
  });
}

/** Asked before every external change leaves, in the transaction that records it. */
@Injectable()
export class UnreadMessages {
  constructor(
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'listPending'>,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: Pick<RuntimeTasksRepository, 'find'>,
  ) {}

  async holdChangeOf({
    agentId,
    ownerId,
    rootId,
  }: Pick<ToolCaller, 'agentId' | 'ownerId' | 'rootId'>): Promise<boolean> {
    const waiting = await this.inbox.listPending(agentId, ownerId);
    if (waiting.length === 0) return false;
    const root = await this.taskRows.find(rootId);
    return holdsExternalChange({
      inAssistant: root?.type === ASSISTANT_TASK_TYPE,
      waiting,
    });
  }
}
