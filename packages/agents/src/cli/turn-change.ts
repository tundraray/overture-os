import { z } from 'zod';

import {
  AgentMessageKindSchema,
  CliInterruptionSchema,
  type CliEvent,
  type CliInterruption,
} from '@overture-os/contracts';
import type { StepMessage } from '@overture-os/runtime';

/** How the work on an assignment ended. */
const AssignmentEndSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('completed') }),
  z.object({
    outcome: z.literal('failed'),
    reason: z.string(),
    message: z.string(),
  }),
]);

export type AssignmentEnd = z.infer<typeof AssignmentEndSchema>;

const { cli_turn_changed: cliTurnChanged } = AgentMessageKindSchema.enum;

/** What the conversation's task is told of a turn: how it ended, or `null` — it began. */
const TurnChangeSchema = z.object({ end: AssignmentEndSchema.nullable() });

/** The message of a conversation's queue about its turn. */
export const turnChange = (end: AssignmentEnd | null) => ({
  kind: cliTurnChanged,
  payload: { end } satisfies z.infer<typeof TurnChangeSchema>,
});

/** How the last ended turn the messages tell of ended; `undefined` — they tell of none. */
export const turnEndOf = (
  messages: readonly StepMessage[],
): AssignmentEnd | undefined =>
  messages
    .flatMap(({ kind, payload }) =>
      kind === cliTurnChanged ? [TurnChangeSchema.parse(payload).end] : [],
    )
    .findLast((end) => end !== null);

const cutOff = (reason: CliInterruption): AssignmentEnd => ({
  outcome: 'failed',
  reason,
  message: 'The desktop app was closed while the CLI was working',
});

/** The end of an assignment whose turn no run of the app leads any more. */
export const LOST_ASSIGNMENT = cutOff(CliInterruptionSchema.enum.turn_lost);

/** What the end of a turn is to its assignment; `undefined` — the user cut it off and goes on with the CLI himself. */
export function assignmentEndOf(
  end: Extract<CliEvent, { kind: 'end' }>,
): AssignmentEnd | undefined {
  switch (end.outcome) {
    case 'completed':
      return { outcome: 'completed' };
    case 'failed':
      return {
        outcome: 'failed',
        reason: end.reason,
        message: end.detail ?? `The CLI failed: ${end.reason}`,
      };
    case 'interrupted':
      return end.reason && cutOff(end.reason);
  }
}
