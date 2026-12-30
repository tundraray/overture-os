import { z } from 'zod';

import {
  CliExecutorSchema,
  CliFailureReasonSchema,
  ToolRefusalReasonSchema,
} from '../agents/agents';
import { FileSummarySchema } from './files';
import { FormSchema } from './form';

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

/** Why the client that reads the conversation cannot write to its CLI. */
export const CliClosedReasonSchema = ToolRefusalReasonSchema.extract([
  'desktop_required',
  'other_desktop',
  'plugin_off',
]);
export type CliClosedReason = z.infer<typeof CliClosedReasonSchema>;

/** The CLI side of a conversation as a client reads it. */
export const CliViewSchema = CliChoiceSchema.extend({
  executor: CliExecutorSchema,
  placeId: PlaceIdSchema,
  /** The sum the CLI itself reported; `null` — it reported none. */
  costUsd: z.number().nonnegative().nullable(),
  /** A turn runs, and the computer it runs on is not connected. */
  offline: z.boolean(),
  /** `null` — this client may write. */
  closed: CliClosedReasonSchema.nullable(),
});
export type CliView = z.infer<typeof CliViewSchema>;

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
  return z.object({
    callId: z.string().min(1),
    name: z.literal(name),
    args,
  });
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
 * A call of a CLI: its name and the arguments its row is drawn from. A path is relative inside the conversation's
 * folder and whole outside it.
 */
export const CliCallSchema = z.discriminatedUnion('name', [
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
      /** The answer would be a secret, so the question is declined. */
      secret: z.literal(true).optional(),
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
export type CliCall = z.infer<typeof CliCallSchema>;

// ---------------------------------------------------------------------------------------------------
// Cards

/** Content of an `agents.cli_permission` card: what the CLI asks to do. */
export const CliPermissionSchema = z.object({
  subject: z.enum(['edit', 'command', 'outside', 'network']),
  /** The file, the command, the path or the address. */
  target: z.string(),
  /** Why, in the program's words. */
  reason: z.string().optional(),
  /**
   * What "until the reply ends" allows: `none` — it is not offered, `same` — what the program itself suggests for the
   * action, `all_edits` — also every edit of a file and commands such as `rm`.
   */
  session: z.enum(['none', 'same', 'all_edits']),
  /** The task of the CLI's sub-agent that asks; absent — the CLI itself asks. */
  subagentTask: z.string().optional(),
});
export type CliPermission = z.infer<typeof CliPermissionSchema>;

/** Content of an `agents.cli_plan` card. */
export const CliPlanSchema = z.object({ text: z.string() });
export type CliPlan = z.infer<typeof CliPlanSchema>;

/** Content of an `agents.cli_start` card: the main agent hands a piece of work to a CLI. */
export const CliStartSchema = z.object({
  executor: CliExecutorSchema,
  task: z.string().min(1),
  files: z.array(FileSummarySchema),
  placeId: PlaceIdSchema,
});
export type CliStart = z.infer<typeof CliStartSchema>;

/** `args` of a decision on an `agents.cli_start` card: the task and the checked files, by id. */
export const CliStartEditSchema = z.strictObject({
  task: z.string().trim().min(1),
  files: z.array(z.uuid()),
});
export type CliStartEdit = z.infer<typeof CliStartEditSchema>;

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
  /** A version below the supported one, or one with another protocol. */
  z.object({
    status: z.enum(['older', 'newer']),
    version: z.string().min(1),
    /** The version the plugin works with. */
    supported: z.string().min(1),
  }),
  z.object({ status: z.enum(['missing', 'failed']) }),
]);
export type CliState = z.infer<typeof CliStateSchema>;

/** Where the folder of a conversation comes from: a chosen path, or the user's folder of the project. */
export const PlaceFolderSchema = z.union([
  z.strictObject({ folder: z.string().min(1) }),
  z.strictObject({ projectId: z.uuid() }),
]);
export type PlaceFolder = z.infer<typeof PlaceFolderSchema>;

/** How the desktop app prepared the folder and the files of a conversation. */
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
