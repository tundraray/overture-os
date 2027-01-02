import { z } from 'zod';

import { CliExecutorSchema, CliFailureReasonSchema } from '../agents/agents';

import { FormAnswersSchema, FormSchema } from './form';
import { ThreadIdSchema } from './threads';

/**
 * A conversation with a CLI of the user's computer (Codex, Claude Code): what the user chose for it, how it reads, the
 * calls its CLI makes, the cards it opens, and what the desktop app tells its window about the CLI.
 */

/** The model and the reasoning level by the CLI's own names; `null` — as the CLI is set up. */
export const CliChoiceSchema = z.strictObject({
  model: z.string().min(1).nullable(),
  effort: z.string().min(1).nullable(),
});
export type CliChoice = z.infer<typeof CliChoiceSchema>;

/** The key of the folder and the files the desktop app keeps for a conversation. */
export const PlaceIdSchema = z.string().min(1).max(255);

/** The CLI side of a conversation as a client reads it. */
export const CliViewSchema = CliChoiceSchema.extend({
  executor: CliExecutorSchema,
  placeId: PlaceIdSchema,
  /** A turn runs, and the computer it runs on is not connected. */
  offline: z.boolean(),
  /** The plugin of the CLI is off for the user: nobody writes to it. */
  pluginOff: z.boolean(),
  /** The client that reads is the desktop app of the computer the CLI works on. */
  here: z.boolean(),
  /** The CLI has not got the first message yet, and its delivery has not failed. */
  firstPending: z.boolean(),
});
export type CliView = z.infer<typeof CliViewSchema>;

/** What the desktop app needs to lead a conversation it knows nothing of yet; `model` and `effort` — of the last turn. */
export const CliConversationSchema = CliChoiceSchema.extend({
  conversationId: ThreadIdSchema,
  placeId: PlaceIdSchema,
  executor: CliExecutorSchema,
  /** The project whose folder the CLI works in; `null` — outside projects. */
  projectId: z.uuid().nullable(),
  /** The seq of the last entry of the history. */
  lastSeq: z.number().int().nonnegative(),
  firstPending: CliViewSchema.shape.firstPending,
});
export type CliConversation = z.infer<typeof CliConversationSchema>;

/** What a failed turn, or one that did not start, tells besides its reason. */
export const CliFailureDetailShape = {
  /** The text of the program on `cli_failed`, of the user's own hook on `cli_hook_blocked`. */
  detail: z.string().min(1).optional(),
  /** When the limit of `cli_limit` is lifted. */
  resetAt: z.iso.datetime().optional(),
};

/** A turn that failed or did not start. */
export const CliFailureSchema = z.object({
  reason: CliFailureReasonSchema,
  ...CliFailureDetailShape,
});
export type CliFailure = z.infer<typeof CliFailureSchema>;

// ---------------------------------------------------------------------------------------------------
// Calls

/** The names a CLI's own calls carry in the history: a closed set, no tool of the platform is among them. */
export const CliToolSchema = z.enum([
  'cli_command',
  'cli_read',
  'cli_search',
  'cli_web',
  'cli_edit',
  'cli_tasks',
  'cli_mcp',
  'cli_plan',
  'cli_question',
  'cli_agent',
  'cli_notice',
  'cli_other',
]);
export type CliTool = z.infer<typeof CliToolSchema>;

function call<Name extends CliTool, Args extends z.ZodType>(
  name: Name,
  args: Args,
) {
  return z.object({ name: z.literal(name), args });
}

/** What a `cli_notice` tells about the work of the program. */
const CliNoticeSchema = z.discriminatedUnion('kind', [
  /** A form of an MCP server of the CLI, declined. */
  z.object({
    kind: z.literal('form'),
    server: z.string(),
    message: z.string(),
  }),
  /** An MCP server of the CLI needs a sign-in. */
  z.object({ kind: z.literal('mcp_sign_in'), server: z.string() }),
  /** The provider answered with another model than the chosen one. */
  z.object({
    kind: z.literal('model_replaced'),
    selected: z.string(),
    actual: z.string(),
  }),
  /** A request of an unknown kind, declined. */
  z.object({ kind: z.literal('unknown_request'), title: z.string() }),
]);

/**
 * What a CLI calls: the name and the arguments its row is drawn from. A path is relative inside the conversation's
 * folder and whole outside it.
 */
export const CliCallBodySchema = z.discriminatedUnion('name', [
  call(
    CliToolSchema.enum.cli_command,
    z.object({ command: z.string(), reason: z.string().optional() }),
  ),
  call(CliToolSchema.enum.cli_read, z.object({ path: z.string() })),
  call(
    CliToolSchema.enum.cli_search,
    z.object({ query: z.string(), path: z.string().optional() }),
  ),
  call(
    CliToolSchema.enum.cli_web,
    z.object({ query: z.string().optional(), url: z.string().optional() }),
  ),
  call(
    CliToolSchema.enum.cli_edit,
    z.object({
      files: z.array(
        z.object({
          path: z.string(),
          change: z.enum(['add', 'update', 'delete']),
          /** The comparison as the CLI sent it. */
          diff: z.string().optional(),
          /** Only the last part of `diff` is here. */
          cut: z.literal(true).optional(),
        }),
      ),
    }),
  ),
  call(
    CliToolSchema.enum.cli_tasks,
    z.object({
      items: z.array(
        z.object({
          text: z.string(),
          status: z.enum(['pending', 'running', 'done']),
        }),
      ),
    }),
  ),
  call(
    CliToolSchema.enum.cli_mcp,
    z.object({ server: z.string(), tool: z.string(), args: z.string() }),
  ),
  call(CliToolSchema.enum.cli_plan, z.object({ text: z.string() })),
  call(
    CliToolSchema.enum.cli_question,
    z.object({
      questions: FormSchema,
      /** The CLI waits for the answer; `false` — it asked and went on. */
      waits: z.boolean(),
    }),
  ),
  /** A sub-agent of the CLI: the answers with this `callId` in `parentCallId` stand inside the call. */
  call(
    CliToolSchema.enum.cli_agent,
    z.object({ task: z.string(), name: z.string().optional() }),
  ),
  call(CliToolSchema.enum.cli_notice, CliNoticeSchema),
  /** An event of an unknown kind, with its data as text. */
  call(
    CliToolSchema.enum.cli_other,
    z.object({ title: z.string(), data: z.string() }),
  ),
]);
export type CliCallBody = z.infer<typeof CliCallBodySchema>;

/** The id of a call in the history; the desktop app gives it, not the CLI. */
export const CliCallIdSchema = z.uuid();

/** A call of a CLI. */
export const CliCallSchema = z.intersection(
  z.object({ callId: CliCallIdSchema }),
  CliCallBodySchema,
);
export type CliCall = z.infer<typeof CliCallSchema>;

/** How a call ended, one of the CLI or an action it called. */
export const CliCallOutcomeSchema = z.enum([
  'success',
  'error',
  'refused',
  'interrupted',
  'unknown',
]);
export type CliCallOutcome = z.infer<typeof CliCallOutcomeSchema>;

// ---------------------------------------------------------------------------------------------------
// Cards

/** Content of an `agents.cli_permission` card: what the CLI asks to do. */
export const CliPermissionSchema = z.object({
  subject: z.enum(['edit', 'command', 'outside', 'network']),
  /** The file, the command, the path or the address. */
  target: z.string(),
  /** Why, in the program's words. */
  reason: z.string().optional(),
  /** The program offers to allow until the reply ends. */
  session: z.boolean(),
  /** The task of the CLI's sub-agent that asks; absent — the CLI itself asks. */
  subagentTask: z.string().optional(),
});
export type CliPermission = z.infer<typeof CliPermissionSchema>;

/** Content of an `agents.cli_plan` card. */
export const CliPlanSchema = z.object({ text: z.string() });

const requestFields = {
  requestId: z.uuid(),
  /** The call the request is about. */
  callId: CliCallIdSchema,
};

/** What the CLI waits for the user to decide; the card of a request has its id. */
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
]);
export type CliRequest = z.infer<typeof CliRequestSchema>;

/** The user's answer to a request; a skipped question is `deny`. */
export const CliDecisionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['allow', 'allow_session', 'deny']) }),
  z.object({ kind: z.literal('form'), answers: FormAnswersSchema }),
]);
export type CliDecision = z.infer<typeof CliDecisionSchema>;

// ---------------------------------------------------------------------------------------------------
// The desktop app and its window

/** A model the CLI offers with its reasoning levels; none — the level is not chosen. */
export const CliModelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  efforts: z.array(z.string().min(1)),
});
export type CliModel = z.infer<typeof CliModelSchema>;

/** Whether the CLI on this computer can work, and why not. */
export const CliStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('checking') }),
  z.object({
    status: z.literal('ready'),
    version: z.string().min(1),
    /** `null` — the program did not name it. */
    account: z.string().min(1).nullable(),
    models: z.array(CliModelSchema),
  }),
  z.object({ status: z.literal('sign_in'), version: z.string().min(1) }),
  z.object({
    status: z.literal('older'),
    version: z.string().min(1),
    /** The lowest version the plugin works with. */
    supported: z.string().min(1),
  }),
  /** A version with another protocol. */
  z.object({ status: z.literal('newer'), version: z.string().min(1) }),
  z.object({ status: z.enum(['missing', 'failed']) }),
]);
export type CliState = z.infer<typeof CliStateSchema>;

/** Where the folder of a conversation comes from: a chosen path, or the user's folder of the project. */
export const PlaceFolderSchema = z.union([
  z.strictObject({ folder: z.string().min(1) }),
  z.strictObject({ projectId: z.uuid() }),
]);
export type PlaceFolder = z.infer<typeof PlaceFolderSchema>;

/** How the desktop app prepared the folder and the files of a conversation; also how it took a message of the server. */
export const PreparedPlaceSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.enum(['ready', 'folder_not_chosen', 'folder_unavailable']),
  }),
  z.object({
    status: z.literal('file_not_saved'),
    /** The file's name. */
    file: z.string().min(1),
    /** Why, in the words of the system or the server. */
    reason: z.string().min(1),
  }),
]);
export type PreparedPlace = z.infer<typeof PreparedPlaceSchema>;
