import { Injectable } from '@nestjs/common';
import { actionArguments } from '@overture-os/agents';
import { maskSecrets } from '@overture-os/common';
import {
  type ActionCall,
  ActionGroundSchema,
  ADMIN_ACTION_PAGE_SIZE,
  type AdminAction,
  type AdminActionListQuery,
  type AdminActionPage,
  ASSISTANT_TASK_TYPE,
  isCodeRunCall,
  ToolOutcomeSchema,
  ToolRefusalReasonSchema,
} from '@overture-os/contracts';
import {
  CodeCallsRepository,
  type ExternalCallOfRun,
  MessagesRepository,
  type SentChangePosition,
  type SentChangeRow,
} from '@overture-os/db';
import { z } from 'zod';
import { apiError } from '../common/api-error';
import { decodeCursor, encodeCursor } from '../common/opaque-cursor';

const ActionCursorSchema = z.strictObject({
  sentMicros: z.number().int().nonnegative(),
  conversationId: z.uuid(),
  seq: z.int32(),
}) satisfies z.ZodType<SentChangePosition>;

const invalidCursor = () =>
  apiError(400, 'VALIDATION_FAILED', ['cursor: not a cursor of this list']);

/** A call as the administrator sees it: what it was about and how it ended, never its content. */
function toActionCall(
  call: Pick<
    SentChangeRow,
    'tool' | 'server' | 'args' | 'outcome' | 'refusalReason'
  >,
): ActionCall {
  const { tool, server, outcome, refusalReason } = call;
  return {
    tool,
    server,
    ...actionArguments(call, maskSecrets),
    outcome: ToolOutcomeSchema.nullable().parse(outcome),
    refusalReason: ToolRefusalReasonSchema.nullable().parse(refusalReason),
  };
}

function toAdminAction(
  row: SentChangeRow,
  calls: readonly ExternalCallOfRun[],
): AdminAction {
  return {
    ...toActionCall(row),
    id: `${row.conversationId}:${row.seq}`,
    at: new Date(row.sentMicros / 1000).toISOString(),
    user: { id: row.userId, name: row.userName, email: row.userEmail },
    conversation: {
      id: row.rootId,
      kind: row.rootType === ASSISTANT_TASK_TYPE ? 'assistant' : 'chat',
    },
    agent: row.agent,
    ground: ActionGroundSchema.parse(row.grant ?? { kind: 'card' }),
    calls: calls.map(toActionCall),
  };
}

/**
 * The journal of external actions: read from the records of the calls, for an administrator who may not read the
 * conversations. No text of a conversation, of a result or of a script leaves the server.
 */
@Injectable()
export class ActionsService {
  constructor(
    private readonly messages: MessagesRepository,
    private readonly codeCalls: CodeCallsRepository,
  ) {}

  async list({ cursor }: AdminActionListQuery): Promise<AdminActionPage> {
    const after =
      cursor === undefined
        ? undefined
        : decodeCursor(cursor, ActionCursorSchema, invalidCursor);
    const rows = await this.messages.sentChanges(
      after,
      ADMIN_ACTION_PAGE_SIZE + 1,
    );
    const shown = rows.slice(0, ADMIN_ACTION_PAGE_SIZE);
    const calls = await this.codeCalls.externalOfRuns(
      shown
        .filter(({ tool, server }) => isCodeRunCall(tool, server))
        .map(({ conversationId, callId }) => ({
          taskId: conversationId,
          callId,
        })),
    );
    const last = shown.at(-1);
    return {
      actions: shown.map((row) =>
        toAdminAction(
          row,
          calls.filter(
            ({ taskId, callId }) =>
              taskId === row.conversationId && callId === row.callId,
          ),
        ),
      ),
      nextCursor:
        last === undefined || rows.length === shown.length
          ? null
          : encodeCursor({
              sentMicros: last.sentMicros,
              conversationId: last.conversationId,
              seq: last.seq,
            } satisfies SentChangePosition),
    };
  }
}
