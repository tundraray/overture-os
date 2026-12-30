import { z } from 'zod';

import { ScriptNameSchema, ToolRefusalReasonSchema } from '../agents/agents';
import { PlaceIdSchema } from './cli';
import { CliAnswerSchema, CliTurnSchema } from './cli-turn';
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

/**
 * Which of the plugin's actions run now. `placeId` — the folder of the conversation whose CLI asks, instead of the
 * project's; `projectId` `null` without it — the answer says nothing of a folder.
 */
const AvailabilityCommandSchema = z.object({
  ...commandFields,
  kind: z.literal('availability'),
  body: z.object({
    actions: z.array(ScriptNameSchema),
    projectId: z.uuid().nullable(),
    placeId: PlaceIdSchema.optional(),
  }),
});

const actionFields = {
  callId: z.string().min(1),
  action: ScriptNameSchema,
  args: z.record(z.string(), z.unknown()),
  threadId: ThreadIdSchema.nullable(),
};

/**
 * Run an action in the project's folder, or in the folder `placeId` of the conversation whose CLI called it, which may
 * be outside projects; `threadId` `null` — for the screen of a new chat.
 */
const ActionCommandSchema = z.object({
  ...commandFields,
  kind: z.literal('action'),
  body: z.union([
    z.object({
      ...actionFields,
      projectId: z.uuid().nullable(),
      placeId: PlaceIdSchema,
    }),
    z.object({
      ...actionFields,
      projectId: z.uuid(),
      placeId: z.undefined().optional(),
    }),
  ]),
});

/** Start a turn of a CLI or attach to it; `stop` of this command only detaches, the CLI goes on. */
const CliTurnCommandSchema = z.object({
  ...commandFields,
  kind: z.literal('cli_turn'),
  body: CliTurnSchema,
});

/** Answer an open request of a CLI. */
const CliAnswerCommandSchema = z.object({
  ...commandFields,
  kind: z.literal('cli_answer'),
  body: CliAnswerSchema,
});

/** A command of a kind this version knows. */
export const DesktopCommandSchema = z.discriminatedUnion('kind', [
  AvailabilityCommandSchema,
  ActionCommandSchema,
  CliTurnCommandSchema,
  CliAnswerCommandSchema,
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

/** Why the desktop app itself does not run an action now. */
export const DesktopRefusalReasonSchema = ToolRefusalReasonSchema.extract([
  'desktop_outdated',
  'folder_not_chosen',
  'folder_unavailable',
  'program_missing',
]);
export type DesktopRefusalReason = z.infer<typeof DesktopRefusalReasonSchema>;

const refusalFields = {
  reason: DesktopRefusalReasonSchema,
  /** The missing program of `program_missing`. */
  detail: z.string().min(1).optional(),
};

/** The value of an answered `availability` command: every asked action by its name. */
export const DesktopAvailabilitySchema = z.record(
  ScriptNameSchema,
  z.discriminatedUnion('available', [
    z.object({ available: z.literal(true) }),
    z.object({ available: z.literal(false), ...refusalFields }),
  ]),
);
export type DesktopAvailability = z.infer<typeof DesktopAvailabilitySchema>;

/**
 * How a command of any kind ended on the user's computer. The `value` of an answered `cli_turn` is a `CliTurnResult`, of
 * a `cli_answer` — a `CliAnswerResult`.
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
  z.strictObject({ outcome: z.literal('refused'), ...refusalFields }),
]);
export type DesktopCommandResult = z.infer<typeof DesktopCommandResultSchema>;

/**
 * Error codes of the desktop routes: a session of the web; a command that is closed or another installation's; events
 * of a turn no step is attached to now, which the app keeps; events of a turn that is over for the server, not the
 * caller's or unknown, whose CLI the app stops.
 */
export const DesktopErrorCodeSchema = z.enum([
  'DESKTOP_SESSION_REQUIRED',
  'COMMAND_NOT_FOUND',
  'TURN_NOT_ATTACHED',
  'TURN_CLOSED',
]);
export type DesktopErrorCode = z.infer<typeof DesktopErrorCodeSchema>;
