import { z } from 'zod';

import { CliExecutorSchema, CliInterruptionSchema } from '../agents/agents';
import {
  CliCallSchema,
  CliChoiceSchema,
  CliFailureSchema,
  CliPermissionSchema,
  CliPlanSchema,
  PlaceIdSchema,
} from './cli';
import { FileSummarySchema } from './files';
import { FormAnswersSchema, FormSchema } from './form';
import { ThreadIdSchema } from './threads';

/**
 * One turn of a CLI between the server and the desktop app that runs it: the bodies and the answers of the commands
 * `cli_turn` and `cli_answer`, and the body of `POST /api/desktop/turns/:turnId/events`.
 */

/** The last accepted event of a turn; events count from 1, `0` — none yet. */
const AcceptedSchema = z.number().int().nonnegative();

/** Body of a `cli_turn` command: starts the turn, or attaches the step to the one that runs. */
export const CliTurnSchema = z.object({
  turnId: z.uuid(),
  /** The conversation whose session of the CLI goes on. */
  conversationId: ThreadIdSchema,
  placeId: PlaceIdSchema,
  executor: CliExecutorSchema,
  after: AcceptedSchema,
  /** Only on the command that starts the turn. */
  start: CliChoiceSchema.extend({
    /** The turn compacts the CLI's context and carries no message. */
    compact: z.boolean(),
    /** The actions of the plugins the CLI may call. */
    actions: z.array(
      z.object({
        name: z.string().min(1),
        description: z.string(),
        /** JSON Schema of the arguments. */
        argsSchema: z.record(z.string(), z.unknown()),
      }),
    ),
  }).optional(),
  /** Every message of the turn; the app skips those the CLI already has. */
  messages: z.array(
    z.object({
      id: z.string().min(1),
      text: z.string(),
      files: z.array(FileSummarySchema),
    }),
  ),
  /** Stop the turn. */
  stop: z.boolean(),
});
export type CliTurn = z.infer<typeof CliTurnSchema>;

/** The value of an answered `cli_turn` command. */
export const CliTurnResultSchema = z.discriminatedUnion('status', [
  /** The server has accepted the turn's `end`. */
  z.object({ status: z.literal('ended') }),
  /** The turn ended before these messages of the command reached the CLI. */
  z.object({
    status: z.literal('turn_ended'),
    messageIds: z.array(z.string().min(1)),
  }),
  /** The turn did not start. */
  CliFailureSchema.extend({ status: z.literal('refused') }),
  /** There is no such turn to attach to. */
  z.object({ status: z.literal('turn_unknown') }),
]);
export type CliTurnResult = z.infer<typeof CliTurnResultSchema>;

/** How a call ended, one of the CLI or an action it called. */
export const CliCallOutcomeSchema = z.enum([
  'success',
  'error',
  'refused',
  'interrupted',
  'unknown',
]);
export type CliCallOutcome = z.infer<typeof CliCallOutcomeSchema>;

/** Body of a `cli_answer` command: the answer to an open request of the CLI. */
export const CliAnswerSchema = z.object({
  turnId: z.uuid(),
  requestId: z.string().min(1),
  answer: z.discriminatedUnion('kind', [
    z.object({ kind: z.enum(['allow', 'allow_session']) }),
    z.object({ kind: z.literal('deny'), comment: z.string().optional() }),
    z.object({ kind: z.literal('form'), answers: FormAnswersSchema }),
    z.object({
      kind: z.literal('action'),
      outcome: CliCallOutcomeSchema,
      text: z.string(),
    }),
  ]),
});
export type CliAnswer = z.infer<typeof CliAnswerSchema>;

/** The value of an answered `cli_answer` command: `gone` — the program has withdrawn the request. */
export const CliAnswerResultSchema = z.enum(['accepted', 'gone']);
export type CliAnswerResult = z.infer<typeof CliAnswerResultSchema>;

const eventFields = { number: z.number().int().positive() };
/** The answer a text belongs to: its live parts and its entry in the history carry the same id. */
const GenerationIdSchema = z.string().min(1);
const endFields = {
  ...eventFields,
  kind: z.literal('end'),
  /** What the turn cost, when the program names it. */
  costUsd: z.number().nonnegative().optional(),
};

/** What the CLI did, for the history. */
export const CliEventSchema = z.discriminatedUnion('kind', [
  z.object({
    ...eventFields,
    kind: z.literal('answer'),
    generationId: GenerationIdSchema,
    text: z.string(),
    thinking: z.string().optional(),
    calls: z.array(CliCallSchema),
    /** The `cli_agent` call whose sub-agent answered; absent — the CLI itself. */
    parentCallId: z.string().min(1).optional(),
  }),
  z.object({
    ...eventFields,
    kind: z.literal('result'),
    callId: z.string().min(1),
    outcome: CliCallOutcomeSchema,
    text: z.string(),
    /** Only the last part of the output is in `text`. */
    cut: z.boolean(),
    /** The code a command ended with. */
    exitCode: z.number().int().optional(),
    /** A command left in the background ended together with the answer. */
    withAnswer: z.literal(true).optional(),
  }),
  z.object({ ...eventFields, kind: z.literal('compacted'), ok: z.boolean() }),
  z.discriminatedUnion('outcome', [
    z.object({ ...endFields, outcome: z.literal('completed') }),
    z.object({
      ...endFields,
      outcome: z.literal('interrupted'),
      /** Absent — the server asked to stop. */
      reason: CliInterruptionSchema.extract(['desktop_closed']).optional(),
    }),
    CliFailureSchema.extend({ ...endFields, outcome: z.literal('failed') }),
  ]),
]);
export type CliEvent = z.infer<typeof CliEventSchema>;

const requestFields = {
  requestId: z.string().min(1),
  callId: z.string().min(1),
};

/** What the CLI waits for: a decision of the user, or the outcome of a plugin's action. */
export const CliRequestSchema = z.discriminatedUnion('kind', [
  CliPermissionSchema.extend({
    ...requestFields,
    kind: z.literal('permission'),
  }),
  z.object({
    ...requestFields,
    kind: z.literal('question'),
    questions: FormSchema,
  }),
  CliPlanSchema.extend({ ...requestFields, kind: z.literal('plan') }),
  z.object({
    ...requestFields,
    kind: z.literal('action'),
    /** The tool name of the plugin's action. */
    action: z.string().min(1),
    args: z.record(z.string(), z.unknown()),
  }),
]);
export type CliRequest = z.infer<typeof CliRequestSchema>;

/** Body of `POST /api/desktop/turns/:turnId/events`: the next events and the state of the turn now. */
export const CliTurnEventsSchema = z.object({
  conversationId: ThreadIdSchema,
  /** In order, without a gap; empty — only the state. */
  events: z
    .array(CliEventSchema)
    .refine(
      (events) =>
        events.every(
          ({ number }, index) => number === events[0].number + index,
        ),
      { message: 'An event number is missing' },
    ),
  /** Every open request: one that is no longer here is withdrawn. */
  requests: z.array(CliRequestSchema),
  /** The part of the text the CLI writes now, from `offset`. */
  live: z
    .object({
      generationId: GenerationIdSchema,
      offset: z.number().int().nonnegative(),
      text: z.string(),
    })
    .optional(),
});
export type CliTurnEvents = z.infer<typeof CliTurnEventsSchema>;

/** Response of `POST /api/desktop/turns/:turnId/events`. */
export const CliTurnEventsResponseSchema = z.object({
  accepted: AcceptedSchema,
});
export type CliTurnEventsResponse = z.infer<typeof CliTurnEventsResponseSchema>;
