import { z } from 'zod';

import { CliInterruptionSchema } from '../agents/agents';

import { CalledActionSchema } from './chat';
import {
  CliCallIdSchema,
  CliCallOutcomeSchema,
  CliCallSchema,
  CliChoiceSchema,
  CliDecisionSchema,
  CliFailureSchema,
  CliRequestSchema,
} from './cli';
import { FileSummarySchema } from './files';
import { PLUGIN_ACTION_TOOL_PREFIX } from './plugin-actions';
import { ThreadIdSchema } from './threads';

/**
 * What the desktop app tells the server about a conversation with a CLI, and the actions it gets for the CLI: the
 * bodies and the answers of `/api/desktop/conversations/:conversationId/events` and `.../actions`.
 */

const eventFields = {
  /** Events of one run of the app count from 1 through all the turns of the conversation. */
  number: z.number().int().positive(),
  /** The time on the user's computer. */
  at: z.iso.datetime(),
};

/** The answer a text belongs to: its live parts and its entry in the history carry the same id. */
const GenerationIdSchema = z.string().min(1);

const messageFields = { ...eventFields, kind: z.literal('message') };

/** A message the app took: words of the server by their id, or the user's own from the window of the app. */
const CliMessageEventSchema = z.union([
  z.object({ ...messageFields, messageId: z.string().min(1) }),
  z.object({
    ...messageFields,
    text: z.string(),
    files: z.array(FileSummarySchema),
  }),
]);

const endFields = { ...eventFields, kind: z.literal('end') };

/** One thing that happened in the conversation. */
export const CliEventSchema = z.union([
  CliMessageEventSchema,
  z.discriminatedUnion('kind', [
    /** The program began to work; it may begin again within one turn. */
    CliChoiceSchema.extend({
      ...eventFields,
      kind: z.literal('start'),
      /** The turn compacts the CLI's context and carries no message. */
      compact: z.boolean(),
    }),
    z.object({
      ...eventFields,
      kind: z.literal('answer'),
      generationId: GenerationIdSchema,
      text: z.string(),
      thinking: z.string().optional(),
      calls: z.array(CliCallSchema),
      /** The `cli_agent` call whose sub-agent answered; absent — the CLI itself. */
      parentCallId: CliCallIdSchema.optional(),
    }),
    /** The CLI called an action of a plugin. */
    z.object({
      ...eventFields,
      kind: z.literal('action'),
      callId: CliCallIdSchema,
      name: z.string().startsWith(PLUGIN_ACTION_TOOL_PREFIX),
      args: z.record(z.string(), z.unknown()),
      action: CalledActionSchema,
    }),
    /** A call of the CLI or an action ended. */
    z.object({
      ...eventFields,
      kind: z.literal('result'),
      callId: CliCallIdSchema,
      outcome: CliCallOutcomeSchema,
      text: z.string(),
      /** Only the last part of the output is in `text`. */
      cut: z.boolean(),
      /** The code a command ended with. */
      exitCode: z.number().int().optional(),
      /** A command left in the background ended together with the answer. */
      withAnswer: z.literal(true).optional(),
      /** The action's time ran out and the program was stopped. */
      timedOut: z.literal(true).optional(),
      /** The file the action uploaded to the conversation. */
      fileId: z.uuid().optional(),
    }),
    z.object({
      ...eventFields,
      kind: z.literal('request'),
      request: CliRequestSchema,
    }),
    /** The user decided, or the program withdrew the request. */
    z.object({
      ...eventFields,
      kind: z.literal('decision'),
      requestId: CliRequestSchema.options[0].shape.requestId,
      answer: z.discriminatedUnion('kind', [
        ...CliDecisionSchema.options,
        z.object({ kind: z.literal('withdrawn') }),
      ]),
    }),
    z.object({ ...eventFields, kind: z.literal('compacted'), ok: z.boolean() }),
    z.discriminatedUnion('outcome', [
      /** The program got every message that stands before this event. */
      z.object({ ...endFields, outcome: z.literal('completed') }),
      z.object({
        ...endFields,
        outcome: z.literal('interrupted'),
        /** Absent — the user stopped the turn. */
        reason: CliInterruptionSchema.extract(['desktop_closed']).optional(),
      }),
      CliFailureSchema.extend({ ...endFields, outcome: z.literal('failed') }),
    ]),
  ]),
]);
export type CliEvent = z.infer<typeof CliEventSchema>;

/** The part of the text the CLI writes now, from `offset`. */
export const CliLiveTextSchema = z.object({
  generationId: GenerationIdSchema,
  offset: z.number().int().nonnegative(),
  text: z.string(),
});
export type CliLiveText = z.infer<typeof CliLiveTextSchema>;

/** Body of `POST /api/desktop/conversations/:conversationId/events`. */
export const CliEventsSchema = z.object({
  /** The run of the app that counts the events. */
  runId: z.uuid(),
  /** In order, without a gap; empty — only to ask about the conversation. */
  events: z
    .array(CliEventSchema)
    .refine(
      (events) =>
        events.every(
          ({ number }, index) => number === events[0].number + index,
        ),
      { message: 'An event number is missing' },
    ),
  live: CliLiveTextSchema.optional(),
  /** The app has carried out the `stop` of an earlier answer. */
  stopDone: z.literal(true).optional(),
});
export type CliEvents = z.infer<typeof CliEventsSchema>;

/** Response of `POST /api/desktop/conversations/:conversationId/events`. */
export const CliEventsResponseSchema = z.object({
  /** The last accepted event of the run; `0` — none yet. */
  accepted: z.number().int().nonnegative(),
  /** The seq of the last entry of the history. */
  lastSeq: z.number().int().nonnegative(),
  /**
   * The server has already closed the words with this id with an error: it accepted nothing from their event on, and
   * the app drops that event.
   */
  refused: z.string().min(1).optional(),
  /** The turn was stopped on the server; comes until the app says `stopDone`. */
  stop: z.literal(true).optional(),
});
export type CliEventsResponse = z.infer<typeof CliEventsResponseSchema>;

/** Response of `GET /api/desktop/conversations/:conversationId/actions`: what the CLI may call in its next turn. */
export const CliActionsSchema = z.object({
  /** The conversation an action puts its file into. */
  threadId: ThreadIdSchema,
  actions: z.array(
    z.object({
      /** The tool name of the action. */
      name: z.string().startsWith(PLUGIN_ACTION_TOOL_PREFIX),
      description: z.string(),
      /** JSON Schema of the arguments. */
      argsSchema: z.record(z.string(), z.unknown()),
      timeoutSeconds: z.number().int().positive(),
      action: CalledActionSchema,
    }),
  ),
});
export type CliActions = z.infer<typeof CliActionsSchema>;
