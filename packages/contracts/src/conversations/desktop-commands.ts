import { z } from 'zod';

import { DesktopRefusalReasonSchema, ScriptNameSchema } from '../agents/agents';

import { CliConversationSchema } from './cli';
import { FileSummarySchema } from './files';
import { ThreadIdSchema } from './threads';

/**
 * The commands the server gives to one installation of the desktop app: the events of `GET /api/desktop/commands` and
 * the body of `POST /api/desktop/commands/:commandId/result`.
 */

const commandFields = {
  commandId: z.uuid(),
  /** How long the app may work on the command. */
  timeoutMs: z.number().int().positive(),
};

/** Run an action in the project's folder; `threadId` `null` — for the screen of a new chat. */
const ActionCommandSchema = z.object({
  ...commandFields,
  kind: z.literal('action'),
  body: z.object({
    callId: z.string().min(1),
    action: ScriptNameSchema,
    args: z.record(z.string(), z.unknown()),
    threadId: ThreadIdSchema.nullable(),
    projectId: z.uuid(),
  }),
});

/**
 * Give words of the server to a CLI, or stop its turn. The words are answered once the server has accepted the event
 * about them.
 */
const CliCommandSchema = z.object({
  ...commandFields,
  kind: z.literal('cli'),
  body: z.discriminatedUnion('do', [
    z.object({
      do: z.literal('message'),
      conversation: CliConversationSchema,
      /** The id of the message in the queue; of the conversation itself for its first message. */
      messageId: z.string().min(1),
      text: z.string(),
      files: z.array(FileSummarySchema),
      /** An agent wrote the words: nobody is asked for a permission in the turn they start. */
      byAgent: z.boolean(),
    }),
    z.object({ do: z.literal('stop'), conversationId: ThreadIdSchema }),
  ]),
});

/** The value of an answered `stop` of a `cli` command: `idle` — no turn runs. */
export const CliStopResultSchema = z.enum(['stopping', 'idle']);
export type CliStopResult = z.infer<typeof CliStopResultSchema>;

/** The query of `GET /api/desktop/commands`. */
export const DesktopCommandsQuerySchema = z.object({
  /** Names one run of the app: it changes whenever the app loses or drops events the server has not accepted. */
  runId: z.uuid(),
});
export type DesktopCommandsQuery = z.infer<typeof DesktopCommandsQuerySchema>;

/** A command of a kind this version knows. */
export const DesktopCommandSchema = z.discriminatedUnion('kind', [
  ActionCommandSchema,
  CliCommandSchema,
]);
export type DesktopCommand = z.infer<typeof DesktopCommandSchema>;

/**
 * An event of the stream: `type` is its SSE name, `data` its body. A command comes with any `kind`: the app reads it by
 * `DesktopCommandSchema` and refuses one it does not know as `desktop_outdated`. `stop` — the command is no longer
 * needed and gets no answer.
 */
export const DesktopEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), data: z.object({}) }),
  z.object({ type: z.literal('ping'), data: z.object({}) }),
  z.object({
    type: z.literal('command'),
    data: z.object({ ...commandFields, kind: z.string(), body: z.unknown() }),
  }),
  z.object({
    type: z.literal('stop'),
    data: z.object({ commandId: commandFields.commandId }),
  }),
]);
export type DesktopEvent = z.infer<typeof DesktopEventSchema>;

/**
 * How a command of any kind ended on the user's computer. The `value` of an answered `cli` is a `PreparedPlace`
 * or a `CliStopResult`.
 */
export const DesktopCommandResultSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('success'),
    value: z.unknown(),
    /** The file the action uploaded to the conversation. */
    fileId: z.uuid().optional(),
  }),
  z.strictObject({
    outcome: z.literal('tool_error'),
    text: z.string(),
    /** The command's time ran out and the program was stopped. */
    timedOut: z.literal(true).optional(),
  }),
  z.strictObject({
    outcome: z.literal('refused'),
    reason: DesktopRefusalReasonSchema,
    /** The missing program of `program_missing`. */
    detail: z.string().min(1).optional(),
  }),
]);
export type DesktopCommandResult = z.infer<typeof DesktopCommandResultSchema>;

/**
 * Error codes of the desktop routes: a session of the web; a command that is closed or another installation's; a
 * conversation that is deleted, not the caller's, of another computer or with a model, whose CLI the app stops and
 * forgets.
 */
export const DesktopErrorCodeSchema = z.enum([
  'DESKTOP_SESSION_REQUIRED',
  'COMMAND_NOT_FOUND',
  'CONVERSATION_CLOSED',
]);
export type DesktopErrorCode = z.infer<typeof DesktopErrorCodeSchema>;
