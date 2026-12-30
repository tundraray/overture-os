import { z } from 'zod';
import {
  ScriptCodeSchema,
  ScriptNameSchema,
  ToolRefusalReasonSchema,
} from '../agents/agents';
import {
  firstRepeat,
  nameSchema,
  typedFieldsSchema,
} from '../agents/typed-fields';
import { fieldSettings, FormTextFormatSchema } from './form';
import { blockProps } from './presentation';
import { McpAppRefusalReasonSchema } from './mcp-apps';
import { PROJECT_FOLDER_ACTIONS } from './project-folder';
import { ApiErrorSchema, ThreadIdSchema } from './threads';

/**
 * Apps: the component set an app's program is written in,
 * the content of an app's version and the names its program and functions call.
 */

/** The component every program's `root` statement calls. */
export const APP_ROOT_COMPONENT = 'App';

/**
 * The type of an action prop: one OpenUI step or `Action([...])` of several. A renderer gives it the meaning of
 * its own action type; the parser does not check it.
 */
export const AppActionSchema = z.unknown();

const boundText = z.string();
const boundNumber = z.number();
const boundFlag = z.boolean();
const boundChoice = z.union([z.string(), z.array(z.string())]);

/**
 * The value props of the input fields: each is bound to a `$variable` of the program, which the field reads and
 * writes. A renderer marks exactly these schemas as bound.
 */
export const APP_BOUND_VALUES: readonly z.ZodType[] = [
  boundText,
  boundNumber,
  boundFlag,
  boundChoice,
];

/** A record of an app's store as the program and a function get it: the server's fields and the data as is. */
export const AppStoreRecordSchema = z.looseObject({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AppStoreRecord = z.infer<typeof AppStoreRecordSchema>;

/** The display components' props: the blocks of `present` without the report's limits. */
const display = blockProps({
  object: z.object,
  text: () => z.string(),
  list: (item) => z.array(item),
  count: z.number(),
  total: z.number(),
});
const TextProps = z.object(display.text);
const MetricsProps = z.object(display.metrics);
const StatusListProps = z.object(display.statusList);
const ProgressProps = z.object(display.progress);
const TableProps = z.object(display.table);
const ChartProps = z.object(display.chart);
const TimelineProps = z.object(display.timeline);
const HeatmapProps = z.object(display.heatmap);
const DiagramProps = z.object(display.diagram);

/** The input fields' props: a label, the bound value, then the settings of the form's field of that kind. */
const input = fieldSettings({
  hint: z.string().optional(),
  required: z.boolean().optional(),
  flag: z.boolean().optional(),
  format: FormTextFormatSchema.optional(),
  length: z.number().optional(),
  unit: z.string().optional(),
  options: z.array(z.string()),
  selected: z.number().optional(),
});
const TextFieldProps = z.object({
  label: z.string(),
  value: boundText,
  ...input.text,
  multiline: z.boolean().optional(),
});
const NumberFieldProps = z.object({
  label: z.string(),
  value: boundNumber,
  ...input.number,
});
const DateFieldProps = z.object({
  label: z.string(),
  value: boundText,
  ...input.date,
});
const SelectProps = z.object({
  label: z.string(),
  value: boundChoice,
  ...input.select,
});
const CheckboxProps = z.object({
  label: z.string(),
  value: boundFlag,
  ...input.base,
});

const ButtonProps = z.object({
  label: z.string(),
  action: AppActionSchema,
});
const field = z.union([
  TextFieldProps,
  NumberFieldProps,
  DateFieldProps,
  SelectProps,
  CheckboxProps,
]);
const FormProps = z.object({
  fields: z.array(field),
  button: ButtonProps,
  title: z.string().optional(),
});
const RecordListProps = z.object({
  collection: z
    .string()
    .describe('The collection of the rows and of the row actions'),
  rows: z
    .array(AppStoreRecordSchema)
    .describe('The records, usually a Query of store_list'),
  columns: z
    .array(z.string())
    .describe(
      'Record fields in column order. The first nonempty value names the row, or its ID if all are empty.',
    ),
  check: z
    .string()
    .optional()
    .describe(
      'A boolean field shown as a check mark; toggling it updates the record',
    ),
  actions: z
    .array(z.object({ label: z.string(), action: AppActionSchema }))
    .optional()
    .describe(
      'Row buttons: a store_update or store_delete of the row; the row gives the record id',
    ),
});

/**
 * A component of the set. A child prop lists the props schemas of the components it takes: a renderer maps each
 * such schema to its component by identity.
 */
export interface AppComponent {
  readonly name: string;
  readonly description: string;
  readonly props: z.ZodObject;
}

// A container's children: every component but the root, a container among them, so the list is read lazily.
const ContainerProps = z.object({
  title: z.string(),
  get children() {
    return z.array(z.union(BLOCKS));
  },
});
const AppProps = z.object({
  title: z.string(),
  get children() {
    return z.array(z.union(BLOCKS));
  },
});

/**
 * The component set of an app's program, in order. The order of a component's props is the order of its
 * positional arguments; props are only appended, and a new required prop gets a default, so saved programs keep
 * parsing.
 */
export const APP_COMPONENTS = [
  {
    name: APP_ROOT_COMPONENT,
    description: 'The app: its title and its blocks',
    props: AppProps,
  },
  {
    name: 'Section',
    description: 'A titled group of blocks',
    props: ContainerProps,
  },
  { name: 'Text', description: 'Short plain text', props: TextProps },
  { name: 'Metrics', description: 'Key figures', props: MetricsProps },
  {
    name: 'StatusList',
    description: 'Items with a step status',
    props: StatusListProps,
  },
  {
    name: 'Progress',
    description: 'Progress of a count toward a total',
    props: ProgressProps,
  },
  {
    name: 'Table',
    description: 'Rows of text cells under columns',
    props: TableProps,
  },
  {
    name: 'Chart',
    description: 'A bar, line, area, pie or scatter chart',
    props: ChartProps,
  },
  {
    name: 'Timeline',
    description: 'Phases in time order',
    props: TimelineProps,
  },
  {
    name: 'Heatmap',
    description: 'Values by row and column',
    props: HeatmapProps,
  },
  { name: 'Diagram', description: 'A Mermaid diagram', props: DiagramProps },
  {
    name: 'TextField',
    description: 'A text input bound to a $variable',
    props: TextFieldProps,
  },
  {
    name: 'NumberField',
    description: 'A number input bound to a $variable',
    props: NumberFieldProps,
  },
  {
    name: 'DateField',
    description:
      'A date input bound to a $variable: YYYY-MM-DD, or YYYY-MM-DDTHH:mm with time',
    props: DateFieldProps,
  },
  {
    name: 'Select',
    description:
      'A choice among options bound to a $variable: one label, or a list of labels when multi',
    props: SelectProps,
  },
  {
    name: 'Checkbox',
    description: 'A yes/no input bound to a $variable',
    props: CheckboxProps,
  },
  {
    name: 'Form',
    description: 'Input fields with a button that acts on their values',
    props: FormProps,
  },
  {
    name: 'Button',
    description:
      'A button: a Mutation run, a Query run, a $variable change or a message to the conversation',
    props: ButtonProps,
  },
  {
    name: 'RecordList',
    description:
      'The records of a store collection as rows with a check mark and row buttons',
    props: RecordListProps,
  },
] as const satisfies readonly AppComponent[];

const FolderChangesProps = z.object({
  changes: PROJECT_FOLDER_ACTIONS.list_changes.value.describe(
    'The Query of list_changes',
  ),
  addAction: ScriptNameSchema.describe(
    'The action that adds a file by its path to the conversation',
  ),
});

/**
 * The components only the program of a shipped plugin's app uses: the renderer draws them, while the builder of the
 * users' apps neither offers nor accepts them.
 */
export const PLUGIN_APP_COMPONENTS = [
  {
    name: 'FolderChanges',
    description:
      "The uncommitted changes of the project's folder, each file with a button that adds it to the conversation",
    props: FolderChangesProps,
  },
] as const satisfies readonly AppComponent[];

// Typed by hand: the containers' props read this list, so it cannot be inferred from the set.
const BLOCKS: z.ZodObject[] = APP_COMPONENTS.filter(
  (component) => component.name !== APP_ROOT_COMPONENT,
).map((component) => component.props);

type RenderedComponent =
  (typeof APP_COMPONENTS)[number] | (typeof PLUGIN_APP_COMPONENTS)[number];

/**
 * The props of each component by its name, as its schema gives them: a renderer of the set is typed by
 * them. A child or an action prop holds what the renderer evaluates, not these schemas' output.
 */
export type AppComponentProps = {
  [Component in RenderedComponent as Component['name']]: z.infer<
    Component['props']
  >;
};

/** The store operations a program's Query and Mutation and a function's `callTool` call by name. */
export const AppStoreOperationSchema = z.enum([
  'store_list',
  'store_create',
  'store_update',
  'store_delete',
]);
export type AppStoreOperation = z.infer<typeof AppStoreOperationSchema>;

/** The fields of a store record the server sets; a record's data never holds them. */
export const APP_STORE_SERVER_FIELDS = [
  'id',
  'createdAt',
  'updatedAt',
] as const;

/**
 * A name or id an app's call puts into its route as one path segment: `.` and `..` would point the request at
 * another route, so they are refused.
 */
export const AppPathSegmentSchema = z
  .string()
  .min(1)
  .refine((value) => value !== '.' && value !== '..', {
    message: 'Must not be . or ..',
  });

/** The data of a store record: a JSON object without the server's fields. */
export const AppStoreDataSchema = z
  .record(z.string(), z.json())
  .superRefine((data, ctx) => {
    for (const field of APP_STORE_SERVER_FIELDS)
      if (field in data)
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `${field} is set by the server`,
        });
  });
export type AppStoreData = z.infer<typeof AppStoreDataSchema>;

/** The direction of a collection's order. */
export const AppStoreOrderSchema = z.enum(['asc', 'desc']);
export type AppStoreOrder = z.infer<typeof AppStoreOrderSchema>;

/**
 * The arguments of `store_list`: records whose data fields equal every field of `where`, in the order of `orderBy`
 * (a data field or a server field) and `order`; without `orderBy` in the order of creation.
 */
export const StoreListArgsSchema = z.strictObject({
  collection: AppPathSegmentSchema,
  where: z.record(z.string(), z.json()).optional(),
  orderBy: z.string().min(1).optional(),
  order: AppStoreOrderSchema.default('asc'),
});
export type StoreListArgs = z.infer<typeof StoreListArgsSchema>;

export const StoreCreateArgsSchema = z.strictObject({
  collection: AppPathSegmentSchema,
  data: AppStoreDataSchema,
});
export type StoreCreateArgs = z.infer<typeof StoreCreateArgsSchema>;

/** The fields of `data` replace the record's fields of the same names; the others stay. */
export const StoreUpdateArgsSchema = z.strictObject({
  collection: AppPathSegmentSchema,
  id: AppPathSegmentSchema,
  data: AppStoreDataSchema,
});
export type StoreUpdateArgs = z.infer<typeof StoreUpdateArgsSchema>;

export const StoreDeleteArgsSchema = z.strictObject({
  collection: AppPathSegmentSchema,
  id: AppPathSegmentSchema,
});
export type StoreDeleteArgs = z.infer<typeof StoreDeleteArgsSchema>;

/** The query of `GET /api/apps/:appId/collections/:collection`: `where` is the text of a JSON object. */
export const AppCollectionQuerySchema = z.strictObject({
  where: z
    .string()
    .transform((text, ctx) => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'where is not JSON' });
        return z.NEVER;
      }
    })
    .pipe(z.record(z.string(), z.json()))
    .optional(),
  orderBy: StoreListArgsSchema.shape.orderBy,
  order: StoreListArgsSchema.shape.order,
});
export type AppCollectionQuery = z.infer<typeof AppCollectionQuerySchema>;

/** The body of `POST` and `PATCH` of a collection's record. */
export const AppStoreBodySchema = z.strictObject({ data: AppStoreDataSchema });
export type AppStoreBody = z.infer<typeof AppStoreBodySchema>;

/** The body of `POST /api/apps/:appId/tools/:tool`: the arguments of the call. */
export const AppCallBodySchema = z.strictObject({
  args: z.record(z.string(), z.unknown()),
});
export type AppCallBody = z.infer<typeof AppCallBodySchema>;

/**
 * Where a plugin's tab or the list of its actions is open: a conversation, or a new chat of a project, which has no
 * conversation yet; neither — a new chat outside projects or a page outside chats.
 */
const pluginPlaceFields = {
  threadId: ThreadIdSchema.optional(),
  projectId: z.uuid().optional(),
};

const isOnePlace = (place: { threadId?: string; projectId?: string }) =>
  place.threadId === undefined || place.projectId === undefined;
const ONE_PLACE = { message: 'threadId and projectId exclude each other' };

/** The query of `GET /api/plugin-actions`. */
export const PluginActionsQuerySchema = z
  .strictObject(pluginPlaceFields)
  .refine(isOnePlace, ONE_PLACE);
export type PluginActionsQuery = z.infer<typeof PluginActionsQuerySchema>;

/** The body of `POST /api/apps/:appId/code/:functionName`: the arguments of the call and the place of the app's tab. */
export const AppFunctionCallBodySchema = AppCallBodySchema.extend(
  pluginPlaceFields,
).refine(isOnePlace, ONE_PLACE);
export type AppFunctionCallBody = z.infer<typeof AppFunctionCallBodySchema>;

/**
 * Body of the 409 MCP_APP_REFUSED of an app's route: why the rights refused the MCP call and which call it was,
 * `mcp__<server>__<tool>`.
 */
export const AppToolRefusedErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('MCP_APP_REFUSED'),
  reason: McpAppRefusalReasonSchema,
  tool: z.string(),
});
export type AppToolRefusedError = z.infer<typeof AppToolRefusedErrorSchema>;

/** Body of the 409 ACTION_UNAVAILABLE: why the shipped plugin's action does not run now. */
export const ActionUnavailableErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('ACTION_UNAVAILABLE'),
  reason: ToolRefusalReasonSchema,
  /** The missing program of `program_missing`. */
  detail: z.string().min(1).optional(),
});
export type ActionUnavailableError = z.infer<
  typeof ActionUnavailableErrorSchema
>;

/** Error codes of an open app's routes and of a plugin's actions (`errorCode` of ApiErrorSchema). */
export const AppsErrorCodeSchema = z.enum([
  'APP_RECORD_NOT_FOUND',
  'APP_FUNCTION_NOT_FOUND',
  'APP_FUNCTION_FAILED',
  'APP_CONSENT_REQUIRED',
  'ACTION_NOT_FOUND',
  'PLUGIN_OFF',
  'ACTION_UNAVAILABLE',
  'PROJECT_NOT_FOUND',
]);
export type AppsErrorCode = z.infer<typeof AppsErrorCodeSchema>;

/** The body of `POST /api/apps/:appId/consent`: the version of the app the viewer saw and consents to. */
export const AppConsentBodySchema = z.strictObject({
  version: z.number().int().positive(),
});
export type AppConsentBody = z.infer<typeof AppConsentBodySchema>;

/**
 * The answer of `GET` and `POST /api/apps/:appId/consent`: the app's active version and whether the viewer consented
 * to it; always `true` for the app's owner.
 */
export const AppConsentStateSchema = z.object({
  version: z.number().int(),
  consented: z.boolean(),
});
export type AppConsentState = z.infer<typeof AppConsentStateSchema>;

/** The answer of `POST /api/apps/:appId/code/:functionName`: what the function returned, `null` when nothing. */
export const AppFunctionResultSchema = z.object({ value: z.unknown() });
export type AppFunctionResult = z.infer<typeof AppFunctionResultSchema>;

/** Why a function returned no value: stopped by its time or memory limit, its script's error, or a broken run. */
export const AppFunctionFailReasonSchema = z.enum([
  'timeout',
  'memory',
  'syntax',
  'exception',
  'result_not_json',
  'crashed',
]);
export type AppFunctionFailReason = z.infer<typeof AppFunctionFailReasonSchema>;

/**
 * Body of the 422 APP_FUNCTION_FAILED: why the function returned no value, the script's message (`null` when the
 * reason carries none) and the run's time limit in seconds.
 */
export const AppFunctionFailedErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('APP_FUNCTION_FAILED'),
  reason: AppFunctionFailReasonSchema,
  text: z.string().nullable(),
  timeoutSeconds: z.number(),
});
export type AppFunctionFailedError = z.infer<
  typeof AppFunctionFailedErrorSchema
>;

/** A function of an app's version: run by name from the program, in the sandbox. */
export const AppFunctionSchema = z.object({
  name: ScriptNameSchema,
  /** What the function takes as `input` and what it returns. */
  description: z.string().trim().min(1).max(1000),
  code: ScriptCodeSchema,
});
export type AppFunction = z.infer<typeof AppFunctionSchema>;

const pluginActionFields = {
  /** The action's name inside its plugin. */
  name: ScriptNameSchema,
  title: nameSchema(80),
  /** What the action does and returns: the model reads it. */
  description: z.string().trim().min(1).max(1000),
  /** The fields of the call's arguments, all required; `context` is the name the server puts the call's context under. */
  inputs: typedFieldsSchema(0).refine(
    (fields) => fields.every((field) => field.name !== 'context'),
    { message: 'the field name context is taken' },
  ),
  /** The action changes the user's data or starts a program: it needs the user's consent. */
  changes: z.boolean(),
  /** The text input whose exact value a conversation's permission is for; without it the permission is for any call. */
  grantBy: ScriptNameSchema.optional(),
};

/** Where an action runs: on the server as the app's function of the same name, or on the user's computer. */
export const PluginActionSchema = z
  .discriminatedUnion('executor', [
    z.object({ ...pluginActionFields, executor: z.literal('server') }),
    z.object({
      ...pluginActionFields,
      executor: z.literal('local'),
      /** The programs the action does not work without. */
      requires: z.array(nameSchema(80)),
      /** The longest one call may work on the computer. */
      timeoutSeconds: z.number().int().positive(),
    }),
  ])
  .refine(
    ({ grantBy, changes, inputs }) =>
      grantBy === undefined ||
      (changes &&
        inputs.some(({ name, type }) => name === grantBy && type === 'string')),
    {
      path: ['grantBy'],
      message: 'grantBy names a text input of a changing action',
    },
  );
export type PluginAction = z.infer<typeof PluginActionSchema>;

const AppProgramSchema = z.string().trim().min(1);

/**
 * The content of an app's version: the program in OpenUI Lang, its root `App`, the app's functions and the actions it
 * declares. `program` is `null` for an app without a screen; only an app of a shipped plugin lacks it or has actions.
 */
export const AppContentSchema = z.object({
  program: AppProgramSchema.nullable(),
  functions: z.array(AppFunctionSchema).superRefine((functions, ctx) => {
    const seen = new Set<string>();
    functions.forEach((fn, index) => {
      if (seen.has(fn.name))
        ctx.addIssue({
          code: 'custom',
          path: [index, 'name'],
          message: 'function names repeat',
        });
      seen.add(fn.name);
    });
  }),
  actions: z
    .array(PluginActionSchema)
    .superRefine((actions, ctx) => {
      const repeated = firstRepeat(actions.map(({ name }) => name));
      if (repeated !== -1)
        ctx.addIssue({
          code: 'custom',
          path: [repeated, 'name'],
          message: 'action names repeat',
        });
    })
    .default([]),
});
export type AppContent = z.infer<typeof AppContentSchema>;

/** The content of a user's own app as its save carries it: always with a screen, never with actions. */
export const AppBodyContentSchema = AppContentSchema.extend({
  program: AppProgramSchema,
  actions: z.tuple([]).default([]),
});
export type AppBodyContent = z.infer<typeof AppBodyContentSchema>;

/** The app a successful `create_app` or `edit_app` call saved, kept in its `tool_result`: the web opens this version. */
export const AppRefSchema = z.object({
  appId: z.string(),
  version: z.number().int().positive(),
});
export type AppRef = z.infer<typeof AppRefSchema>;

/**
 * One problem of a program: the statement it is in (`null` when it belongs to the whole text), a code and a
 * message for the model.
 */
export const AppProgramProblemSchema = z.object({
  statement: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});
export type AppProgramProblem = z.infer<typeof AppProgramProblemSchema>;
