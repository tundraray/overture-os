import { z } from 'zod';

/** What the app reads of the messages `codex app-server` exchanges, line by line; other fields and methods are left. */

export const RequestIdSchema = z.union([z.string(), z.number()]);
export type RequestId = z.infer<typeof RequestIdSchema>;

export const LineSchema = z.union([
  z.object({
    id: RequestIdSchema,
    method: z.string(),
    params: z.unknown(),
  }),
  z.object({ method: z.string(), params: z.unknown() }),
  z.object({
    id: z.number(),
    error: z.object({ code: z.number(), message: z.string() }),
  }),
  z.object({ id: z.number(), result: z.unknown() }),
]);

// ---------------------------------------------------------------------------------------------------
// Answers

export const AnySchema = z.unknown();

export const AccountSchema = z.object({
  account: z.object({ email: z.string().nullish() }).nullable(),
  requiresOpenaiAuth: z.boolean(),
});

export const ModelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      displayName: z.string().min(1),
      isDefault: z.boolean(),
      defaultReasoningEffort: z.string().min(1),
      supportedReasoningEfforts: z.array(
        z.object({ reasoningEffort: z.string().min(1) }),
      ),
    }),
  ),
  nextCursor: z.string().nullable(),
});

const WindowSchema = z
  .object({ usedPercent: z.number(), resetsAt: z.number().nullable() })
  .nullable();
export const RateLimitsSchema = z.object({
  rateLimits: z.object({ primary: WindowSchema, secondary: WindowSchema }),
});
export type RateLimits = z.infer<typeof RateLimitsSchema>;

/** The settings in force in a folder. */
export const SettingsSchema = z.object({
  config: z.object({
    model: z.string().nullish(),
    model_reasoning_effort: z.string().nullish(),
  }),
});

export const ThreadSchema = z.object({
  thread: z.object({ id: z.string().min(1) }),
});

// ---------------------------------------------------------------------------------------------------
// Items

const ActionSchema = z.object({
  type: z.string(),
  path: z.string().nullish(),
  query: z.string().nullish(),
});
const ProgressSchema = z.enum([
  'inProgress',
  'completed',
  'failed',
  'declined',
]);

const item = <Type extends string, Shape extends z.ZodRawShape>(
  type: Type,
  shape: Shape,
) => z.object({ type: z.literal(type), id: z.string().min(1), ...shape });

const KnownItemSchema = z.discriminatedUnion('type', [
  item('userMessage', {}),
  item('hookPrompt', {}),
  item('agentMessage', {
    text: z.string(),
    /** Questions the program asked without waiting. */
    questions: z
      .array(
        z.object({
          title: z.string(),
          options: z.array(z.string()).nullable(),
        }),
      )
      .nullish(),
  }),
  item('reasoning', { summary: z.array(z.string()) }),
  item('plan', { text: z.string() }),
  item('commandExecution', {
    command: z.string(),
    status: ProgressSchema,
    commandActions: z.array(ActionSchema),
    aggregatedOutput: z.string().nullable(),
    exitCode: z.number().int().nullable(),
  }),
  item('fileChange', {
    status: ProgressSchema,
    changes: z.array(
      z.object({
        path: z.string(),
        kind: z.object({
          type: z.enum(['add', 'update', 'delete']),
          /** Where the edit moves the file. */
          move_path: z.string().nullish(),
        }),
        diff: z.string(),
      }),
    ),
  }),
  item('mcpToolCall', {
    server: z.string(),
    tool: z.string(),
    arguments: z.unknown(),
    status: ProgressSchema,
    result: z.object({ content: z.array(z.unknown()) }).nullable(),
    error: z.object({ message: z.string() }).nullable(),
  }),
  item('webSearch', {
    query: z.string(),
    action: z.object({ url: z.string().nullish() }).nullable(),
  }),
  /** How models of the second multi-agent version tell of a sub-agent. */
  item('subAgentActivity', {
    kind: z.enum(['started', 'interacted', 'interrupted', 'completed']),
    agentThreadId: z.string().min(1),
    agentPath: z.string(),
  }),
  /** The same of the first version; `receiverThreadIds` are known once the call has completed. */
  item('collabAgentToolCall', {
    tool: z.string(),
    receiverThreadIds: z.array(z.string()),
    prompt: z.string().nullable(),
  }),
  item('contextCompaction', {}),
]);

const UnknownItemSchema = z
  .looseObject({ type: z.string(), id: z.string().min(1) })
  .transform(({ id, type, ...data }) => ({
    type: 'unknown' as const,
    id,
    title: type,
    data: JSON.stringify(data),
  }));

const ItemSchema = z.union([KnownItemSchema, UnknownItemSchema]);
export type Item = z.infer<typeof ItemSchema>;
export type ItemOf<Type extends Item['type']> = Extract<Item, { type: Type }>;

// ---------------------------------------------------------------------------------------------------
// Notifications

export const TurnErrorSchema = z.object({
  message: z.string(),
  /** A name, or an object with the name as its only key. */
  codexErrorInfo: z
    .union([
      z.string(),
      z.record(
        z.string(),
        z
          .object({ httpStatusCode: z.number().nullish() })
          .nullable()
          .catch(null),
      ),
    ])
    .nullable(),
});
export type TurnError = z.infer<typeof TurnErrorSchema>;

const notification = <Method extends string, Shape extends z.ZodRawShape>(
  method: Method,
  shape: Shape,
) => z.object({ method: z.literal(method), params: z.object(shape) });

const ofThread = { threadId: z.string() };
const ofItem = { ...ofThread, itemId: z.string(), delta: z.string() };

export const NotificationSchema = z.discriminatedUnion('method', [
  notification('thread/status/changed', {
    ...ofThread,
    status: z.object({ type: z.string() }),
  }),
  notification('turn/started', {
    ...ofThread,
    turn: z.object({ id: z.string() }),
  }),
  notification('turn/completed', {
    ...ofThread,
    turn: z.object({
      id: z.string(),
      status: z.enum(['completed', 'interrupted', 'failed']),
      error: TurnErrorSchema.nullable(),
    }),
  }),
  notification('item/started', { ...ofThread, item: ItemSchema }),
  notification('item/completed', { ...ofThread, item: ItemSchema }),
  notification('item/agentMessage/delta', ofItem),
  notification('item/commandExecution/outputDelta', ofItem),
  notification('turn/plan/updated', {
    ...ofThread,
    plan: z.array(
      z.object({
        step: z.string(),
        status: z.enum(['pending', 'inProgress', 'completed']),
      }),
    ),
  }),
  notification('model/rerouted', {
    ...ofThread,
    fromModel: z.string(),
    toModel: z.string(),
  }),
  notification('mcpServer/startupStatus/updated', {
    name: z.string(),
    failureReason: z.string().nullish(),
  }),
  notification('serverRequest/resolved', { requestId: RequestIdSchema }),
]);
export type Notification = z.infer<typeof NotificationSchema>;

export const KNOWN_NOTIFICATIONS: ReadonlySet<string> = new Set(
  NotificationSchema.options.map(({ shape }) => shape.method.value),
);

// ---------------------------------------------------------------------------------------------------
// Requests of the program

const ofCall = { ...ofThread, itemId: z.string().min(1) };

/** Strict all through: a consent goes back as it was asked, so a field no card shows makes the request unknown. */
const FileAccessSchema = z.strictObject({
  read: z.array(z.string()).nullish(),
  write: z.array(z.string()).nullish(),
  /** How deep patterns are looked up; it opens nothing. */
  globScanMaxDepth: z.number().nullish(),
  entries: z
    .array(
      z.strictObject({
        access: z.string(),
        path: z.union([
          z.strictObject({ type: z.literal('path'), path: z.string() }),
          z.strictObject({
            type: z.literal('glob_pattern'),
            pattern: z.string(),
          }),
          z.strictObject({
            type: z.literal('special'),
            value: z.strictObject({
              kind: z.string(),
              path: z.string().nullish(),
              subpath: z.string().nullish(),
            }),
          }),
        ]),
      }),
    )
    .nullish(),
});
export const AccessSchema = z.strictObject({
  network: z.strictObject({ enabled: z.boolean().nullable() }).nullish(),
  fileSystem: FileAccessSchema.nullish(),
});
export type Access = z.infer<typeof AccessSchema>;

export const ProgramRequestSchema = z.discriminatedUnion('method', [
  notification('item/commandExecution/requestApproval', {
    ...ofCall,
    command: z.string().nullish(),
    cwd: z.string().nullish(),
    reason: z.string().nullish(),
    networkApprovalContext: z.object({ host: z.string() }).nullish(),
    additionalPermissions: AccessSchema.nullish(),
    /** The answers the program offers: a name, or an object with the name as its only key. */
    availableDecisions: z
      .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
      .nullish(),
  }),
  notification('item/fileChange/requestApproval', {
    ...ofCall,
    reason: z.string().nullish(),
    grantRoot: z.string().nullish(),
  }),
  notification('item/permissions/requestApproval', {
    ...ofCall,
    cwd: z.string(),
    reason: z.string().nullish(),
    permissions: AccessSchema,
  }),
  notification('item/tool/requestUserInput', {
    ...ofCall,
    isBlocking: z.boolean(),
    questions: z.array(
      z.object({
        id: z.string(),
        header: z.string(),
        question: z.string(),
        isSecret: z.boolean(),
        options: z
          .array(z.object({ label: z.string(), description: z.string() }))
          .nullable(),
      }),
    ),
  }),
  notification('mcpServer/elicitation/request', {
    ...ofThread,
    serverName: z.string(),
    message: z.string().optional(),
    title: z.string().optional(),
  }),
]);
export type ProgramRequest = z.infer<typeof ProgramRequestSchema>;
export type RequestParams<Method extends ProgramRequest['method']> = Extract<
  ProgramRequest,
  { method: Method }
>['params'];
