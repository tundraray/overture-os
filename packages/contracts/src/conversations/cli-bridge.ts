import { z } from 'zod';

import { HistoryEntrySchema } from './chat';
import {
  CliCallSchema,
  CliChoiceSchema,
  CliDecisionSchema,
  CliRequestSchema,
} from './cli';
import { CliLiveTextSchema } from './cli-events';
import { FileSummarySchema } from './files';
import { ThreadIdSchema } from './threads';

/** What the window of the desktop app and its main process tell each other about a conversation with a CLI. */

/** A message the user writes to the CLI in the window. */
export const CliMessageSchema = z.object({
  text: z.string(),
  files: z.array(FileSummarySchema),
  /** The model of this turn and the next ones; absent — as it was. */
  choice: CliChoiceSchema.optional(),
});
export type CliMessage = z.infer<typeof CliMessageSchema>;

/** What became of a decision: `gone` — the program has withdrawn the request. */
export const CliDecisionOutcomeSchema = z.enum(['accepted', 'gone']);
export type CliDecisionOutcome = z.infer<typeof CliDecisionOutcomeSchema>;

/** A message of the user that is not in the history: it waits for its turn, or a stop left it unsent. */
const WaitingCliMessageSchema = z.object({
  messageId: z.string().min(1),
  text: z.string(),
  files: z.array(FileSummarySchema),
  createdAt: z.iso.datetime(),
});

/** A request of the CLI with the call it is about. */
const CliCardSchema = z.object({
  request: CliRequestSchema,
  call: CliCallSchema,
  createdAt: z.iso.datetime(),
  /** `null` — the card waits for the user. */
  decision: z
    .object({ answer: CliDecisionSchema, decidedAt: z.iso.datetime() })
    .nullable(),
});

/** The conversation as the main process leads it. */
export const CliLedStateSchema = z.object({
  turn: z.discriminatedUnion('status', [
    z.object({ status: z.literal('idle') }),
    z.object({
      status: z.enum(['working', 'stopping']),
      /** The turn compacts the CLI's context. */
      compact: z.boolean(),
    }),
  ]),
  /** What the next turn runs on. */
  choice: CliChoiceSchema,
  cards: z.array(CliCardSchema),
  queue: z.array(WaitingCliMessageSchema),
  /** What a stop left unsent: the user sends or deletes it himself. */
  held: z.array(WaitingCliMessageSchema),
});
export type CliLedState = z.infer<typeof CliLedStateSchema>;

/** Entries of the history by the seq they have or will have; they replace every entry of the main process from `from` on. */
const CliLedEntriesSchema = z.object({
  from: z.number().int().positive(),
  entries: z.array(HistoryEntrySchema),
});

/** What the main process holds of a conversation when the window starts to follow it. */
export const CliSnapshotSchema = CliLedEntriesSchema.extend({
  state: CliLedStateSchema,
  /** The whole text the CLI writes now; `null` — it writes none. */
  live: CliLiveTextSchema.omit({ offset: true }).nullable(),
});
export type CliSnapshot = z.infer<typeof CliSnapshotSchema>;

const changeFields = { conversationId: ThreadIdSchema };

/** A change of a conversation the main process leads. */
export const CliChangeSchema = z.discriminatedUnion('kind', [
  CliLedEntriesSchema.extend({ ...changeFields, kind: z.literal('entries') }),
  z.object({
    ...changeFields,
    kind: z.literal('state'),
    state: CliLedStateSchema,
  }),
  CliLiveTextSchema.extend({ ...changeFields, kind: z.literal('text') }),
]);
export type CliChange = z.infer<typeof CliChangeSchema>;
