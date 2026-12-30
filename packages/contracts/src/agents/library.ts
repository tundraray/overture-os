import { z } from 'zod';
import { ModelIdSchema } from '../access/access';
import {
  RunCodeArgsSchema,
  ScriptCodeSchema,
  ScriptNameSchema,
  ScriptToolArgsSchema,
} from './agents';
import { BuiltinRoleKindSchema, LanguageSchema } from '../access/identity';
import { McpServerNameSchema } from '../access/mcp';
import { AppContentSchema, type AppContent } from '../conversations/apps';

/**
 * Library of agents and deep agents (design-library.md, deep-agents design-agent-types.md, Contract Definitions). Lengths and shapes
 * answered 400 live here; rules that carry a `reason` (all servers outside a system record, a role
 * the owner is not in, a holder that does not exist) are the service's, because the pipe's 400 has
 * no `reason`.
 */

export const RECORD_NAME_MAX_LENGTH = 80;
export const RECORD_DESCRIPTION_MAX_LENGTH = 300;
export const SUBAGENT_NAME_MAX_LENGTH = 80;
export const SUBAGENT_DESCRIPTION_MAX_LENGTH = 300;
export const DEEP_AGENT_SUBAGENTS_MIN = 1;
export const DEEP_AGENT_SUBAGENTS_MAX = 10;
export const SUBAGENT_MAX_RUNS_MIN = 1;
export const SUBAGENT_MAX_RUNS_MAX = 20;
/**
 * The subagent every deep agent has besides its record's (deep-agents/design-task.md, Contract
 * `task`): a record's subagent may not take this name.
 */
export const GENERAL_PURPOSE_SUBAGENT = 'general-purpose';
export const RECORD_MAX_TURNS_MIN = 1;
export const RECORD_MAX_TURNS_MAX = 200;
/**
 * A skill's version (plugins design-skills.md): the main instruction and each part's
 * text, their sum, the parts and the scripts.
 */
export const SKILL_TEXT_MAX_LENGTH = 20_000;
export const SKILL_TOTAL_TEXT_MAX_LENGTH = 100_000;
export const SKILL_PARTS_MAX = 10;
export const SKILL_PART_NAME_MAX_LENGTH = 64;
export const SKILL_PART_DESCRIPTION_MAX_LENGTH = 300;
export const SKILL_SCRIPTS_MAX = 10;
/** Skills one agent or deep agent version preloads (plugins design-skills.md KD-4). */
export const RECORD_SKILLS_MAX = 5;
/** The organisation's and the user's instruction alike (agent-guidance design-server.md, Data Model). */
export const INSTRUCTIONS_MAX_LENGTH = 4_000;

/**
 * Keys of the default agents, one per task type (data-model design-agents.md, KD-4): every enabled user
 * sees them, their audience is fixed and they cannot be deleted.
 */
export const BuiltinKeySchema = z.enum([
  'chat',
  'assistant',
  'agent',
  'deep_agent',
  'trainer',
  'judge',
]);
export type BuiltinKey = z.infer<typeof BuiltinKeySchema>;

/** Built-in key of the main-chat agent, the root of every ordinary conversation. */
export const CHAT_BUILTIN_KEY = BuiltinKeySchema.enum.chat;
/** Built-in key of the assistant agent, the root of a user's permanent conversation. */
export const ASSISTANT_BUILTIN_KEY = BuiltinKeySchema.enum.assistant;
/** Built-in key of the trainer agent, which runs every training and test run. */
export const TRAINER_BUILTIN_KEY = BuiltinKeySchema.enum.trainer;
/** Built-in key of the judge agent, a child of the trainer that judges a test run or a pair of replays (judge-agent KD-1). */
export const JUDGE_BUILTIN_KEY = BuiltinKeySchema.enum.judge;

const PLATFORM_STARTED_KEYS: ReadonlySet<string | null> = new Set([
  CHAT_BUILTIN_KEY,
  ASSISTANT_BUILTIN_KEY,
  TRAINER_BUILTIN_KEY,
  JUDGE_BUILTIN_KEY,
]);

/**
 * Whether only the platform starts the record of this key — the main chat and the assistant as roots of their
 * conversations, the trainer and the judge in a training: it is never listed, never started by name or chip.
 */
export function isPlatformStarted(builtinKey: string | null): boolean {
  return PLATFORM_STARTED_KEYS.has(builtinKey);
}
/** Key of the super administrator role in `BUILTIN_NAMES`: a role has no `builtinKey`, it is known by its name. */
export const BUILTIN_ROLE_KEY = BuiltinRoleKindSchema.enum.super_admin;
/** Key of the everyone role in `BUILTIN_NAMES` (access-levels KD-5). */
export const EVERYONE_ROLE_KEY = BuiltinRoleKindSchema.enum.everyone;

/**
 * The names the built-in rows migration gives the built-in records by `builtinKey` and the built-in roles by
 * kind (i18n design-web.md, KD-6; UXRD MC-7). A name equal to its seeded one was not renamed: the web shows it
 * in the page's language from its catalogue.
 */
export const BUILTIN_NAMES = {
  [CHAT_BUILTIN_KEY]: 'Main chat',
  [ASSISTANT_BUILTIN_KEY]: 'Assistant',
  [BuiltinKeySchema.enum.deep_agent]: 'Deep agent',
  [TRAINER_BUILTIN_KEY]: 'Trainer',
  [JUDGE_BUILTIN_KEY]: 'Judge',
  [BUILTIN_ROLE_KEY]: 'Super administrator',
  [EVERYONE_ROLE_KEY]: 'All users',
} as const;

export type BuiltinNameKey = keyof typeof BUILTIN_NAMES;

const isBuiltinNameKey = (key: string): key is BuiltinNameKey =>
  Object.hasOwn(BUILTIN_NAMES, key);

/**
 * The key of a built-in record, or of a built-in role, still under its seeded name; `null` for any other name,
 * an administrator's among them. A role has no `builtinKey` and passes its kind's key.
 */
export function seededBuiltinKey(named: {
  builtinKey: string | null;
  name: string;
}): BuiltinNameKey | null {
  const { builtinKey, name } = named;
  if (builtinKey === null || !isBuiltinNameKey(builtinKey)) return null;
  return BUILTIN_NAMES[builtinKey] === name ? builtinKey : null;
}
/** "All servers" in a record's server list; only a system record may hold it. */
export const ALL_SERVERS = '*';

/** Error codes of the library (`errorCode` of ApiErrorSchema); a body that fails a schema is VALIDATION_FAILED. */
export const LibraryErrorCode = {
  RECORD_NOT_FOUND: 'RECORD_NOT_FOUND',
  RECORD_READ_ONLY: 'RECORD_READ_ONLY',
  RECORD_VERSION_CONFLICT: 'RECORD_VERSION_CONFLICT',
  RECORD_NAME_TAKEN: 'RECORD_NAME_TAKEN',
  RECORD_REJECTED: 'RECORD_REJECTED',
  /** 403: the deep agent is visible, but its memory is not open to the user. */
  MEMORY_FORBIDDEN: 'MEMORY_FORBIDDEN',
} as const;
export type LibraryErrorCode =
  (typeof LibraryErrorCode)[keyof typeof LibraryErrorCode];

/** `reason` of a 422 RECORD_REJECTED. */
export const LibraryRejectReasonSchema = z.enum([
  'server_not_allowed',
  'all_servers_not_allowed',
  'model_not_allowed',
  /** A model new to the record cannot call tools (model-catalogue KD-5). */
  'tools_not_supported',
  'agent_not_visible',
  'skill_not_visible',
  'holder_not_found',
  'builtin',
  /** An app's program does not pass the check. */
  'program_invalid',
]);
export type LibraryRejectReason = z.infer<typeof LibraryRejectReasonSchema>;

/** `reason` of a 409 RECORD_NAME_TAKEN: the owner's own name, or the name of a system record. */
export const RecordNameTakenReasonSchema = z.enum(['own', 'system']);
export type RecordNameTakenReason = z.infer<typeof RecordNameTakenReasonSchema>;

/**
 * `skill` is a library record that never starts (agent-guidance design-server.md, KD-5); neither does `plugin`, the
 * record that holds a plugin's records and servers, nor `app`, a mini-app the
 * user opens.
 */
export const RecordKindSchema = z.enum([
  'agent',
  'deep_agent',
  'skill',
  'plugin',
  'app',
]);
export type RecordKind = z.infer<typeof RecordKindSchema>;
/** The kinds a start, a schedule, a memory and a training take; a skill, a plugin and an app are never among them. */
export const StartableKindSchema = RecordKindSchema.exclude([
  RecordKindSchema.enum.skill,
  RecordKindSchema.enum.plugin,
  RecordKindSchema.enum.app,
]);
export type StartableKind = z.infer<typeof StartableKindSchema>;

/** The record is of a kind that starts: a skill, a plugin or an app answers every start path as a missing record. */
export function isStartableKind(kind: RecordKind): kind is StartableKind {
  return StartableKindSchema.safeParse(kind).success;
}

/** Platform tools an agent record may hold. `run_code` and `start_deep_agent` are never stored in a record. */
export const RecordToolSchema = z.enum([
  'start_agent',
  'message_agent',
  'list_agents',
  'stop_agent',
]);
export type RecordTool = z.infer<typeof RecordToolSchema>;

/** The names of the two start tools, as the API registers them and the web recognises them in a feed. */
export const START_AGENT_TOOL = RecordToolSchema.enum.start_agent;
export const START_DEEP_AGENT_TOOL = 'start_deep_agent';
/** The tool a deep agent assigns work to its subagents with (deep-agents/design-task.md KD-6). */
export const TASK_TOOL = 'task';
/** The tool a model reads a skill of its catalogue with (agent-guidance design-server.md, KD-6). */
export const READ_SKILL_TOOL = 'read_skill';
/**
 * `agent` of `start_agent` that starts a fork of the caller; no record may take this name (data-model
 * design-agents.md).
 */
export const FORK_AGENT = 'fork';

/** The names of the record tools of the main chat (deep-agents design-agent-types.md). */
export const LIST_RECORDS_TOOL = 'list_records';
export const READ_RECORD_TOOL = 'read_record';
export const CREATE_RECORD_TOOL = 'create_record';
export const EDIT_RECORD_TOOL = 'edit_record';
export const DELETE_RECORD_TOOL = 'delete_record';
export const ChatRecordToolSchema = z.enum([
  LIST_RECORDS_TOOL,
  READ_RECORD_TOOL,
  CREATE_RECORD_TOOL,
  EDIT_RECORD_TOOL,
  DELETE_RECORD_TOOL,
]);
export type ChatRecordTool = z.infer<typeof ChatRecordToolSchema>;

/** The id of a record, role or user. */
export const IdSchema = z.uuid();
const IsoDateSchema = z.iso.datetime();
/** The version of a record. */
export const VersionSchema = z.number().int().positive();

/**
 * The record chip of a message (custom-agents design-runtime.md, KD-4): shown next to its text. A skill's chip
 * starts nothing; the model reads the skill (plugins design-skills.md KD-6).
 */
export const ChipRecordSchema = z.object({
  id: IdSchema,
  kind: RecordKindSchema,
  name: z.string().min(1),
});
export type ChipRecord = z.infer<typeof ChipRecordSchema>;

/**
 * A name stays on one line: no line break or other control character, so a name can never add a line
 * of its own to a tool description (custom-agents design-runtime.md, Security Considerations).
 */
// oxlint-disable-next-line no-control-regex -- the C0 and C1 controls (Unicode Cc) as a range: model providers reject \P{Cc} in a tool schema's pattern
export const ONE_LINE = /^[^\u0000-\u001F\u007F-\u009F]*$/;

/**
 * `pattern` replaces the one-line rule with a stricter one rather than adding a second `.regex()`: zod emits two
 * patterns as an `allOf`, which the tool schema sent to the model turns into an empty object.
 */
function lineSchema(maxLength: number, pattern = ONE_LINE) {
  return z
    .string()
    .trim()
    .max(maxLength)
    .regex(pattern, { message: 'forbidden characters' });
}

function nameSchema(maxLength: number, pattern = ONE_LINE) {
  return lineSchema(maxLength, pattern).min(1);
}

function hasNoRepeats(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function listWithoutRepeats<T extends z.ZodType<string>>(item: T) {
  return z.array(item).refine(hasNoRepeats, { message: 'values repeat' });
}

// ---------- Content ----------

const PromptSchema = z.string().min(1);
const MaxTurnsSchema = z
  .number()
  .int()
  .min(RECORD_MAX_TURNS_MIN)
  .max(RECORD_MAX_TURNS_MAX);
const ServersSchema = listWithoutRepeats(
  z.union([McpServerNameSchema, z.literal(ALL_SERVERS)]),
);
const ToolsSchema = listWithoutRepeats(RecordToolSchema);
/** `null` — the default chat model at the start of a run. */
const RecordModelSchema = ModelIdSchema.nullable();
/** A record and one of its versions: a skill an agent's version preloads, a record a plugin's release names. */
export const RecordPinSchema = z.object({
  recordId: IdSchema,
  versionId: IdSchema,
});
export type RecordPin = z.infer<typeof RecordPinSchema>;

/** The records of the pairs, in their order: a read version's skills as a save's body sends them back. */
export function pinnedRecordIds(pins: readonly RecordPin[]): string[] {
  return pins.map((pin) => pin.recordId);
}

/**
 * Preloaded skills of a stored version, in the order of the preload block: each record with the version every run
 * of this agent version reads.
 */
const SkillPinsSchema = z
  .array(RecordPinSchema)
  .max(RECORD_SKILLS_MAX)
  .refine((pins) => hasNoRepeats(pins.map((pin) => pin.recordId)), {
    message: 'skills repeat',
  })
  .default([]);
/** Preloaded skills as a save's body names them: record ids; the save pins each to a version. */
const SkillIdsSchema = listWithoutRepeats(IdSchema)
  .max(RECORD_SKILLS_MAX)
  .default([]);

const agentFields = {
  prompt: PromptSchema,
  servers: ServersSchema,
  model: RecordModelSchema,
  maxTurns: MaxTurnsSchema,
  /** Agent records this agent may start. */
  agents: listWithoutRepeats(IdSchema),
  tools: ToolsSchema,
};

export const AgentContentSchema = z.object({
  ...agentFields,
  skills: SkillPinsSchema,
});
export type AgentContent = z.infer<typeof AgentContentSchema>;
const AgentBodyContentSchema = z.object({
  ...agentFields,
  skills: SkillIdsSchema,
});
/** An agent's content as a save's body carries it: skills by record id. */
export type AgentBodyContent = z.infer<typeof AgentBodyContentSchema>;

/** A subagent: a copy inside its deep agent, called by its name (KD-1). */
const SubagentSchema = z.object({
  name: nameSchema(SUBAGENT_NAME_MAX_LENGTH),
  /** When to call the subagent. */
  description: z.string().trim().min(1).max(SUBAGENT_DESCRIPTION_MAX_LENGTH),
  prompt: PromptSchema,
  servers: ServersSchema,
  model: RecordModelSchema,
  maxTurns: MaxTurnsSchema,
  /** Runs of the subagent within one run of its deep agent. */
  maxRuns: z
    .number()
    .int()
    .min(SUBAGENT_MAX_RUNS_MIN)
    .max(SUBAGENT_MAX_RUNS_MAX),
});
export type Subagent = z.infer<typeof SubagentSchema>;

/** A typed field: a script's input or result field, a procedure's input or an operation's result field. */
const TypedFieldSchema = z.object({
  name: ScriptNameSchema,
  description: nameSchema(1000),
  type: z.enum(['string', 'number', 'boolean', 'json']),
});
export type TypedField = z.infer<typeof TypedFieldSchema>;

/** A script's list of fields, at most 10, names not repeated. */
function scriptFieldsSchema(min: number) {
  return z
    .array(TypedFieldSchema)
    .min(min)
    .max(10)
    .superRefine((fields, ctx) => {
      const repeated = firstRepeat(fields.map(({ name }) => name));
      if (repeated !== -1)
        ctx.addIssue({
          code: 'custom',
          path: [repeated, 'name'],
          message: 'field names repeat',
        });
    });
}

/** A saved script of a deep agent's version (self-learning design-scripts.md, Contract Definitions). */
export const ScriptSchema = z.object({
  name: ScriptNameSchema,
  /** When to call the script and what it returns. */
  description: nameSchema(1000),
  /** The fields of the call's `input`; none — the input is not checked. */
  inputFields: scriptFieldsSchema(0).default([]),
  /** The fields of the result; `null` — the result passes as it is. */
  outputFields: scriptFieldsSchema(1).nullable().default(null),
  code: ScriptCodeSchema,
  class: RunCodeArgsSchema.shape.class,
  /** `null` — the deep agent itself, otherwise the name of one of its subagents. */
  owner: z.string().nullable(),
});
export type Script = z.infer<typeof ScriptSchema>;

/** `try_script` arguments: the draft's fields and the `input` a saved script's call gives. */
export const TryScriptArgsSchema = ScriptSchema.pick({
  name: true,
  inputFields: true,
  outputFields: true,
  code: true,
  class: true,
  owner: true,
}).extend({
  input: ScriptToolArgsSchema.shape.input.describe(
    "The script's global `input`, as a saved script's call would give it",
  ),
});
export type TryScriptArgs = z.infer<typeof TryScriptArgsSchema>;

/** A procedure is a versioned linear sequence of read scripts and named subagents (agent-procedures DD). */
const ProcedureNameSchema = ScriptNameSchema;
const ProcedureValueRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('input'), field: ProcedureNameSchema }),
  z.object({
    kind: z.literal('operation'),
    operationId: ProcedureNameSchema,
    field: ProcedureNameSchema,
  }),
]);
const ProcedureBindingSchema = z.object({
  name: ProcedureNameSchema,
  from: ProcedureValueRefSchema,
});
const ProcedureEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({
    operationId: ProcedureNameSchema,
    kind: z.literal('operation_result'),
  }),
  z.object({
    operationId: ProcedureNameSchema,
    kind: z.literal('child_source'),
    callIdField: ProcedureNameSchema,
  }),
]);
const ProcedureTaskFieldSchema = TypedFieldSchema.extend({
  description: nameSchema(500),
  type: z.literal('string'),
});
const procedureOperationShape = {
  id: ProcedureNameSchema,
  inputs: z.array(ProcedureBindingSchema).max(10),
};
export const ProcedureOperationSchema = z.discriminatedUnion('kind', [
  z.object({
    ...procedureOperationShape,
    kind: z.literal('script'),
    script: ScriptSchema.shape.name,
  }),
  z.object({
    ...procedureOperationShape,
    kind: z.literal('task'),
    subagent: SubagentSchema.shape.name,
    instruction: z.string().trim().min(1).max(8000),
    outputs: z.array(ProcedureTaskFieldSchema).max(10),
  }),
]);
export type ProcedureOperation = z.infer<typeof ProcedureOperationSchema>;

export const ProcedureDefinitionSchema = z.object({
  name: ProcedureNameSchema,
  description: nameSchema(1000),
  inputs: z.array(TypedFieldSchema).max(10),
  operations: z.array(ProcedureOperationSchema).min(1).max(10),
  completion: z.object({
    outputs: z.array(ProcedureBindingSchema).min(1).max(10),
    evidence: z.array(ProcedureEvidenceSchema).min(1).max(10),
  }),
});
export type ProcedureDefinition = z.infer<typeof ProcedureDefinitionSchema>;

type ProcedureBinding = z.infer<typeof ProcedureBindingSchema>;

/** An operation's result fields: a script operation's are its script's `outputFields`; `null` — no such script or schema. */
export function procedureOperationFields(
  operation: ProcedureOperation,
  scripts: readonly Pick<Script, 'name' | 'outputFields'>[],
): readonly TypedField[] | null {
  if (operation.kind === 'task') return operation.outputs;
  return (
    scripts.find(({ name }) => name === operation.script)?.outputFields ?? null
  );
}

/** Check the definition's references against the same immutable version, never against a live agent. */
function checkProcedures(
  content: {
    procedures: readonly ProcedureDefinition[];
    scripts: readonly Script[];
    subagents: readonly { name: string }[];
  },
  ctx: z.RefinementCtx,
): void {
  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: 'custom', path: ['procedures', ...path], message });
  };
  const repeated = firstRepeat(content.procedures.map(({ name }) => name));
  if (repeated !== -1) issue([repeated, 'name'], 'procedure names repeat');

  content.procedures.forEach((procedure, index) => {
    const unique = (
      names: readonly string[],
      path: (string | number)[],
      key: string,
    ): void => {
      const duplicate = firstRepeat(names);
      if (duplicate !== -1)
        issue([index, ...path, duplicate, key], 'names repeat');
    };
    unique(
      procedure.inputs.map(({ name }) => name),
      ['inputs'],
      'name',
    );
    unique(
      procedure.operations.map(({ id }) => id),
      ['operations'],
      'id',
    );

    const available = new Map<string, readonly TypedField[] | null>();
    const checkBindings = (
      bindings: readonly ProcedureBinding[],
      path: (string | number)[],
    ): void => {
      unique(
        bindings.map(({ name }) => name),
        path,
        'name',
      );
      bindings.forEach(({ from }, bindingIndex) => {
        const fields =
          from.kind === 'input'
            ? procedure.inputs
            : available.get(from.operationId);
        if (!fields?.some(({ name }) => name === from.field)) {
          issue(
            [index, ...path, bindingIndex, 'from'],
            'no such input or earlier operation field',
          );
        }
      });
    };
    procedure.operations.forEach((operation, operationIndex) => {
      const path = ['operations', operationIndex];
      if (operation.kind === 'script') {
        const script = content.scripts.find(
          ({ name }) => name === operation.script,
        );
        if (script?.class !== 'read' || script.owner !== null) {
          issue(
            [index, ...path, 'script'],
            'the procedure needs a read script owned by the deep agent',
          );
        } else if (script.outputFields === null) {
          issue(
            [index, ...path, 'script'],
            'the procedure needs a script with result fields',
          );
        }
        const bound = operation.inputs.map(({ name }) => name).sort();
        const expected = (script?.inputFields ?? [])
          .map(({ name }) => name)
          .sort();
        if (bound.join('\n') !== expected.join('\n')) {
          issue(
            [index, ...path, 'inputs'],
            'the inputs must bind exactly the input fields of the script',
          );
        }
      } else if (
        !content.subagents.some(({ name }) => name === operation.subagent)
      ) {
        issue([index, ...path, 'subagent'], 'no such subagent');
      }
      checkBindings(operation.inputs, [...path, 'inputs']);
      if (operation.kind === 'task')
        unique(
          operation.outputs.map(({ name }) => name),
          [...path, 'outputs'],
          'name',
        );
      available.set(
        operation.id,
        procedureOperationFields(operation, content.scripts),
      );
    });
    checkBindings(procedure.completion.outputs, ['completion', 'outputs']);
    procedure.completion.evidence.forEach((evidence, evidenceIndex) => {
      const path = [index, 'completion', 'evidence', evidenceIndex];
      const operation = procedure.operations.find(
        ({ id }) => id === evidence.operationId,
      );
      if (operation === undefined) {
        issue([...path, 'operationId'], 'no such operation');
      } else if (
        evidence.kind === 'child_source' &&
        (operation.kind !== 'task' ||
          !operation.outputs.some(({ name }) => name === evidence.callIdField))
      ) {
        issue([...path, 'callIdField'], 'no such field of a task operation');
      }
    });
  });
}

const deepAgentFields = {
  prompt: PromptSchema,
  servers: ServersSchema,
  model: RecordModelSchema,
  maxTurns: MaxTurnsSchema,
  subagents: z
    .array(SubagentSchema)
    .min(DEEP_AGENT_SUBAGENTS_MIN)
    .max(DEEP_AGENT_SUBAGENTS_MAX),
  /** Subagent whose report becomes the answer; `null` — the deep agent writes it. */
  finalSubagent: z.string().nullable(),
  /** `task` takes an instruction with a list of items, one subagent per item (FR-24); on by default. */
  listDelegation: z.boolean().default(true),
  /** Runs of the deep agent and its subagents keep a memory; only people change it, never on a default agent. */
  selfLearning: z.boolean().default(false),
  scripts: z.array(ScriptSchema).max(100).default([]),
  procedures: z.array(ProcedureDefinitionSchema).max(10).default([]),
};

export const DeepAgentContentSchema = z
  .object({ ...deepAgentFields, skills: SkillPinsSchema })
  .superRefine(checkDeepAgent);
export type DeepAgentContent = z.infer<typeof DeepAgentContentSchema>;
const DeepAgentBodyContentSchema = z
  .object({ ...deepAgentFields, skills: SkillIdsSchema })
  .superRefine(checkDeepAgent);
/** A deep agent's content as a save's body carries it: skills by record id. */
export type DeepAgentBodyContent = z.infer<typeof DeepAgentBodyContentSchema>;

/** The deep agent's rules across its fields: subagent names, the final subagent, script names and owners, procedures. */
function checkDeepAgent(
  content: z.infer<z.ZodObject<typeof deepAgentFields>>,
  ctx: z.RefinementCtx,
): void {
  const names = content.subagents.map((subagent) => subagent.name);
  if (!hasNoRepeats(names.map((name) => name.toLowerCase()))) {
    ctx.addIssue({
      code: 'custom',
      path: ['subagents'],
      message: 'subagent names repeat',
    });
  }
  const reserved = names.findIndex(
    (name) => name.toLowerCase() === GENERAL_PURPOSE_SUBAGENT,
  );
  if (reserved !== -1) {
    ctx.addIssue({
      code: 'custom',
      path: ['subagents', reserved, 'name'],
      message: `${GENERAL_PURPOSE_SUBAGENT} is the name of the built-in subagent`,
    });
  }
  if (
    content.finalSubagent !== null &&
    !names.includes(content.finalSubagent)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['finalSubagent'],
      message: 'no such subagent',
    });
  }
  const scriptNames = new Set<string>();
  content.scripts.forEach((script, index) => {
    const name = script.name.toLowerCase();
    if (scriptNames.has(name)) {
      ctx.addIssue({
        code: 'custom',
        path: ['scripts', index, 'name'],
        message: 'script names repeat',
      });
    }
    scriptNames.add(name);
    if (script.owner !== null && !names.includes(script.owner)) {
      ctx.addIssue({
        code: 'custom',
        path: ['scripts', index, 'owner'],
        message: 'no such subagent',
      });
    }
  });
  checkProcedures(content, ctx);
}

const SkillTextSchema = z.string().min(1).max(SKILL_TEXT_MAX_LENGTH);

/** A part of a skill: the model reads it with `read_skill` and `part` when its description says (KD-5). */
const SkillPartSchema = z.object({
  name: nameSchema(SKILL_PART_NAME_MAX_LENGTH),
  /** When to read the part. */
  description: nameSchema(SKILL_PART_DESCRIPTION_MAX_LENGTH),
  text: SkillTextSchema,
});
export type SkillPart = z.infer<typeof SkillPartSchema>;

/** A script of a skill: a deep agent's script without `owner` (KD-5). */
export const SkillScriptSchema = ScriptSchema.omit({ owner: true });
export type SkillScript = z.infer<typeof SkillScriptSchema>;

/** The names repeat without case: the issue goes on the first repeat. */
function firstRepeat(names: readonly string[]): number {
  const seen = new Set<string>();
  return names.findIndex((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
}

/** A skill's version (plugins design-skills.md). */
export const SkillContentSchema = z
  .object({
    /** The main instruction. */
    text: SkillTextSchema,
    parts: z.array(SkillPartSchema).max(SKILL_PARTS_MAX).default([]),
    scripts: z.array(SkillScriptSchema).max(SKILL_SCRIPTS_MAX).default([]),
  })
  .superRefine((content, ctx) => {
    const repeatedPart = firstRepeat(content.parts.map((part) => part.name));
    if (repeatedPart !== -1) {
      ctx.addIssue({
        code: 'custom',
        path: ['parts', repeatedPart, 'name'],
        message: 'part names repeat',
      });
    }
    const repeatedScript = firstRepeat(
      content.scripts.map((script) => script.name),
    );
    if (repeatedScript !== -1) {
      ctx.addIssue({
        code: 'custom',
        path: ['scripts', repeatedScript, 'name'],
        message: 'script names repeat',
      });
    }
    const total = content.parts.reduce(
      (sum, part) => sum + part.text.length,
      content.text.length,
    );
    if (total > SKILL_TOTAL_TEXT_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: `the instruction and the parts exceed ${SKILL_TOTAL_TEXT_MAX_LENGTH} characters`,
      });
    }
  });
export type SkillContent = z.infer<typeof SkillContentSchema>;

/** The agent kinds' content as a version stores it and a read answers it: skills as pairs. */
const STORED_CONTENTS = {
  agent: AgentContentSchema,
  deep_agent: DeepAgentContentSchema,
};
/** The agent kinds' content as a save's body carries it: skills as record ids. */
const BODY_CONTENTS = {
  agent: AgentBodyContentSchema,
  deep_agent: DeepAgentBodyContentSchema,
};

/**
 * `kind` and the content of that kind, joined to the given fields; `contents` are the agent kinds' content
 * schemas, `agentFields` join the two agent kinds only, `skillFields` the skill only.
 */
function withContentByKind<
  AC extends z.ZodType,
  DC extends z.ZodType,
  T extends z.ZodRawShape,
  A extends z.ZodRawShape = Record<never, never>,
  S extends z.ZodRawShape = Record<never, never>,
>(
  contents: { readonly agent: AC; readonly deep_agent: DC },
  fields: T,
  agentFields?: A,
  skillFields?: S,
) {
  return z.discriminatedUnion('kind', [
    z.object({
      ...fields,
      ...(agentFields as A),
      kind: z.literal(RecordKindSchema.enum.agent),
      content: contents.agent,
    }),
    z.object({
      ...fields,
      ...(agentFields as A),
      kind: z.literal(RecordKindSchema.enum.deep_agent),
      content: contents.deep_agent,
    }),
    z.object({
      ...fields,
      ...(skillFields as S),
      kind: z.literal(RecordKindSchema.enum.skill),
      content: SkillContentSchema,
    }),
  ]);
}

export const PLUGIN_RECORDS_MAX = 50;
export const PLUGIN_SERVERS_MAX = 20;

/**
 * A plugin's version, its release (plugins design-plugins.md, KD-1): each record of the plugin with the id of the
 * version the release names, and the registry servers the lead added himself.
 */
export const PluginContentSchema = z.object({
  records: z
    .array(RecordPinSchema)
    .max(PLUGIN_RECORDS_MAX)
    .refine(
      (records) => hasNoRepeats(records.map((record) => record.recordId)),
      { message: 'records repeat' },
    ),
  servers: listWithoutRepeats(McpServerNameSchema).max(PLUGIN_SERVERS_MAX),
});
export type PluginContent = z.infer<typeof PluginContentSchema>;

/** A record's kind and the content of that kind, as the bodies and the stored rows hold it. */
export type RecordBody =
  | { readonly kind: 'agent'; readonly content: AgentContent }
  | { readonly kind: 'deep_agent'; readonly content: DeepAgentContent }
  | { readonly kind: 'skill'; readonly content: SkillContent }
  | { readonly kind: 'plugin'; readonly content: PluginContent }
  | { readonly kind: 'app'; readonly content: AppContent };
/** The body of a record that starts: an agent or a deep agent. */
export type StartableBody = Extract<RecordBody, { kind: StartableKind }>;

// ---------- Bodies ----------

/**
 * The name a model calls a record by in `start_agent`, `start_deep_agent`, `read_skill` and `task` (data-model
 * design-agents.md); a plugin's record is called `plugin:name` (plugins design-plugins.md, KD-3).
 */
export const RecordNameSchema = nameSchema(RECORD_NAME_MAX_LENGTH);

/** The name a record is saved under: one line and no colon, which parts a plugin's name from its record's (KD-2). */
const StoredRecordNameSchema = nameSchema(
  RECORD_NAME_MAX_LENGTH,
  // oxlint-disable-next-line no-control-regex -- the C0 and C1 controls (Unicode Cc) as a range: model providers reject \p{Cc} in a tool schema's pattern
  /^[^\u0000-\u001F\u007F-\u009F:]*$/,
);

const recordTextFields = {
  name: StoredRecordNameSchema,
  /** May hold line breaks: a tool description collapses them when it builds the record's line. */
  description: z.string().trim().min(1).max(RECORD_DESCRIPTION_MAX_LENGTH),
};

/** A new record offers itself in the chat unless its creator says otherwise. */
export const NEW_RECORD_OFFER_IN_CHAT = true;

/**
 * A new record with content: of POST /api/library, of POST /api/admin/library and of the main chat. A skill's
 * `offerInChat` is its auto-invocation (KD-3): on unless the body says otherwise.
 */
export const CreateRecordBodySchema = withContentByKind(
  BODY_CONTENTS,
  recordTextFields,
  {},
  { offerInChat: z.boolean().default(NEW_RECORD_OFFER_IN_CHAT) },
);

/** A skill a trainer drafts for its attempt: the record's name and description and the version's content. */
export const SkillDraftSchema = SkillContentSchema.safeExtend(recordTextFields);
export type SkillDraft = z.infer<typeof SkillDraftSchema>;
export type CreateRecordBody = z.infer<typeof CreateRecordBodySchema>;

/** An app's name, description and content: the body of its save on the library's routes and by the build tools. */
const appBodyFields = {
  ...recordTextFields,
  kind: z.literal(RecordKindSchema.enum.app),
  content: AppContentSchema,
};

/**
 * Body of POST /api/library: a record with content, a plugin — a name and a description, its first version
 * empty — or an app.
 */
export const CreateLibraryBodySchema = z.discriminatedUnion('kind', [
  ...CreateRecordBodySchema.options,
  z.object({
    ...recordTextFields,
    kind: z.literal(RecordKindSchema.enum.plugin),
  }),
  z.object(appBodyFields),
]);
export type CreateLibraryBody = z.infer<typeof CreateLibraryBodySchema>;

/**
 * Body of PUT /api/library/:id and PUT /api/admin/library/:id: `version` is the one the edit
 * started from. The kind never changes; a skill's edit always says its `offerInChat` (KD-3).
 */
export const UpdateRecordBodySchema = withContentByKind(
  BODY_CONTENTS,
  {
    ...recordTextFields,
    version: VersionSchema,
  },
  {},
  { offerInChat: z.boolean() },
);
export type UpdateRecordBody = z.infer<typeof UpdateRecordBodySchema>;

/**
 * Body of PUT /api/library/:id: a record's edit, a plugin's release — the servers the lead added himself; the
 * server builds `records` from the plugin's records — or an app's new version.
 */
export const UpdateLibraryBodySchema = z.discriminatedUnion('kind', [
  ...UpdateRecordBodySchema.options,
  z.object({
    ...recordTextFields,
    version: VersionSchema,
    kind: z.literal(RecordKindSchema.enum.plugin),
    content: PluginContentSchema.pick({ servers: true }),
  }),
  z.object({ ...appBodyFields, version: VersionSchema }),
]);
export type UpdateLibraryBody = z.infer<typeof UpdateLibraryBodySchema>;

// ---------- Build tools of the main chat ----------

/** The main chat's tool that builds a new app and saves it as the user's record. */
export const CREATE_APP_TOOL = 'create_app';
/** The main chat's tool that saves a new version of an app the user owns. */
export const EDIT_APP_TOOL = 'edit_app';

const AppFunctionsArgSchema = AppContentSchema.shape.functions
  .default([])
  .describe('The functions of the app; none by default');

/** Arguments of `create_app`: the app's name, its description for the library list, its program and its functions. */
export const CreateAppArgsSchema = z.object({
  name: recordTextFields.name.describe('The name of the app in the library'),
  description: recordTextFields.description.describe(
    'What the app is for, one or two sentences: the library list shows it',
  ),
  program: AppContentSchema.shape.program.describe(
    'The whole program in OpenUI Lang, starting with root = App(...)',
  ),
  functions: AppFunctionsArgSchema,
});
export type CreateAppArgs = z.infer<typeof CreateAppArgsSchema>;

/**
 * Arguments of `edit_app`: only the changed statements of the program, the new or replacing functions, the names of
 * the functions to remove, and a new name or description when they change.
 */
export const EditAppArgsSchema = z.object({
  appId: z.string().min(1).describe('The id of the app'),
  patch: z
    .string()
    .default('')
    .describe(
      'Only the changed or new statements of the program; name = null removes a statement',
    ),
  functions: AppFunctionsArgSchema.describe(
    'New functions and functions that replace the ones of the same name',
  ),
  removeFunctions: z
    .array(ScriptNameSchema)
    .default([])
    .describe('The names of the functions to remove'),
  name: recordTextFields.name.optional(),
  description: recordTextFields.description.optional(),
});
export type EditAppArgs = z.infer<typeof EditAppArgsSchema>;

/**
 * Body of PUT /api/library/:id/audience: the holders of a plugin — "all", roles, users (plugins
 * design-plugins.md, KD-6); nobody — only its lead and the administrators see it.
 */
export const RecordAudienceBodySchema = z.object({
  everyone: z.boolean(),
  roleIds: listWithoutRepeats(IdSchema),
  userIds: listWithoutRepeats(IdSchema),
});
export type RecordAudienceBody = z.infer<typeof RecordAudienceBodySchema>;

/**
 * Body of POST /api/library/:id/copy: the language of the copy mark and of an unrenamed built-in name; `pluginId` —
 * the copy goes into that plugin (plugins design-plugins.md, KD-9).
 */
export const CopyRecordBodySchema = z.object({
  language: LanguageSchema,
  pluginId: IdSchema.optional(),
});
export type CopyRecordBody = z.infer<typeof CopyRecordBodySchema>;

/** Body of POST /api/library/:id/rollback: the active version the plugin's lead or the app's owner saw. */
export const RollbackRecordBodySchema = z.object({ version: VersionSchema });
export type RollbackRecordBody = z.infer<typeof RollbackRecordBodySchema>;

/** Body and response of PUT /api/library/:id/enabled: the viewer turns a plugin on or off for himself. */
export const PluginEnabledSchema = z.object({ enabled: z.boolean() });
export type PluginEnabled = z.infer<typeof PluginEnabledSchema>;

// ---------- Responses ----------

/** Owner of a user record; `disabled` — the account is disabled. */
const RecordAuthorSchema = z.object({
  id: IdSchema,
  name: z.string(),
  disabled: z.boolean(),
});
export type RecordAuthor = z.infer<typeof RecordAuthorSchema>;

/**
 * Audience as the viewer may see it: the owner, and an admin on a system record, see it whole;
 * anyone else gets only the roles they are in, without `everyone` and `users`.
 */
const RecordAudienceSchema = z.object({
  everyone: z.boolean().optional(),
  roles: z.array(
    z.object({ id: IdSchema, name: z.string(), member: z.boolean() }),
  ),
  users: z.array(z.object({ id: IdSchema, name: z.string() })).optional(),
});
export type RecordAudience = z.infer<typeof RecordAudienceSchema>;

/** What the viewer lacks to run the record; `subagent` `null` — the agent or the deep agent itself. */
const MissingRightSchema = z.object({
  subagent: z.string().nullable(),
  servers: z.array(McpServerNameSchema),
  model: ModelIdSchema.nullable(),
});
export type MissingRight = z.infer<typeof MissingRightSchema>;

/** `draft` of a plugin's record against the active release (KD-4); only the lead's read names it. */
export const PluginDraftSchema = z.enum(['changed', 'new', 'removed']);
export type PluginDraft = z.infer<typeof PluginDraftSchema>;

/** What a plugin holds, as its viewer may see it (plugins design-plugins.md). */
const PluginCompositionSchema = z.object({
  records: z.array(
    z.object({
      id: IdSchema,
      kind: RecordKindSchema,
      name: z.string(),
      description: z.string(),
      version: VersionSchema,
      draft: PluginDraftSchema.nullable(),
    }),
  ),
  /** `records` — the names of the plugin's records that need the server; `manual` — the lead added it himself. */
  servers: z.array(
    z.object({
      name: McpServerNameSchema,
      records: z.array(z.string()),
      manual: z.boolean(),
    }),
  ),
  /** Newest first; `null` — the viewer does not lead the plugin. */
  versions: z
    .array(
      z.object({
        version: VersionSchema,
        createdAt: IsoDateSchema,
        author: RecordAuthorSchema.nullable(),
        active: z.boolean(),
      }),
    )
    .nullable(),
});
export type PluginComposition = z.infer<typeof PluginCompositionSchema>;

/** Fields of a summary row except `kind`, which the detail narrows with its content. */
const recordViewFields = {
  id: IdSchema,
  name: z.string(),
  description: z.string(),
  version: VersionSchema,
  updatedAt: IsoDateSchema,
  offerInChat: z.boolean(),
  builtinKey: z.string().nullable(),
  /** The viewer is the owner. */
  mine: z.boolean(),
  /** `null` — a system record. */
  author: RecordAuthorSchema.nullable(),
  audience: RecordAudienceSchema,
  /** The plugin the record belongs to; `null` — not a plugin's record. */
  plugin: z.object({ id: IdSchema, name: z.string() }).nullable(),
  /** Whether the viewer turned the plugin on; `null` — not a plugin. */
  enabled: z.boolean().nullable(),
  /** `null` — not a plugin. */
  composition: PluginCompositionSchema.nullable(),
  /** Empty — the viewer has every right the record needs. */
  missingRights: z.array(MissingRightSchema),
  canEdit: z.boolean(),
  canShare: z.boolean(),
  canDelete: z.boolean(),
};

/** Row of GET /api/library and of the panel lists `system` and `shared`. */
export const RecordSummarySchema = z.object({
  ...recordViewFields,
  kind: RecordKindSchema,
});
export type RecordSummary = z.infer<typeof RecordSummarySchema>;

/** A skill of an agent's list as its page names it: no text (agent-guidance design-server.md, AC-06.7). */
const ConnectedSkillSchema = z.object({
  id: IdSchema,
  name: z.string(),
  description: z.string(),
});
export type ConnectedSkill = z.infer<typeof ConnectedSkillSchema>;

/**
 * Response of GET /api/library/:id and of every write that returns the record. `connectedSkills` — every
 * undeleted skill of an agent's list, in its order, whoever views the record.
 */
export const RecordDetailSchema = z.discriminatedUnion('kind', [
  ...withContentByKind(STORED_CONTENTS, recordViewFields, {
    connectedSkills: z.array(ConnectedSkillSchema),
  }).options,
  z.object({
    ...recordViewFields,
    kind: z.literal(RecordKindSchema.enum.plugin),
    content: PluginContentSchema,
  }),
  z.object({
    ...recordViewFields,
    kind: z.literal(RecordKindSchema.enum.app),
    content: AppContentSchema,
  }),
]);
export type RecordDetail = z.infer<typeof RecordDetailSchema>;

/** Response of POST /api/library/:id/copy. */
export const CopyResultSchema = z.object({
  record: RecordDetailSchema,
  removedServers: z.array(
    z.object({
      subagent: z.string().nullable(),
      servers: z.array(McpServerNameSchema),
    }),
  ),
  replacedModels: z.array(
    z.object({
      subagent: z.string().nullable(),
      from: ModelIdSchema,
      to: ModelIdSchema,
    }),
  ),
  /** Agents the copy may not start: the copier does not see them. */
  removedAgents: z.array(IdSchema),
  /** Skills the copy lost: the copier does not see them, or they are deleted. */
  removedSkills: z.array(IdSchema),
});
export type CopyResult = z.infer<typeof CopyResultSchema>;

/** Response of GET /api/library/choices. */
export const LibraryChoicesSchema = z.object({
  /** Servers the user may use, by name. */
  servers: z.array(McpServerNameSchema),
  /** Model of a new record; `null` while no default chat model is chosen. */
  defaultModel: ModelIdSchema.nullable(),
  /** "Maximum steps" of a new record, set by an administrator. */
  defaultMaxTurns: MaxTurnsSchema,
});
export type LibraryChoices = z.infer<typeof LibraryChoicesSchema>;

/** Body of PUT /api/admin/library/settings. */
export const UpdateLibrarySettingsBodySchema = z.object({
  defaultMaxTurns: MaxTurnsSchema,
});
export type UpdateLibrarySettingsBody = z.infer<
  typeof UpdateLibrarySettingsBodySchema
>;

/** Response of GET/PUT /api/admin/library/settings. `updatedAt: null` while the default stands. */
export const LibrarySettingsSchema = UpdateLibrarySettingsBodySchema.extend({
  updatedAt: IsoDateSchema.nullable(),
});
export type LibrarySettings = z.infer<typeof LibrarySettingsSchema>;

// ---------- The name rule ----------

/** What the name rule (KD-5) reads of a record: a header of `listVisible` or a row of the library list. */
export type NameCandidate = {
  kind: RecordKind;
  name: string;
  builtinKey: string | null;
  mine: boolean;
  author: RecordAuthor | null;
};

/** The rank of KD-5: the viewer's own agent, then a colleague's, then a system one. */
function nameRank(record: NameCandidate): number {
  if (record.mine) return 0;
  return record.author === null ? 2 : 1;
}

/**
 * The agents a name starts (data-model design-agents.md, KD-5) — the one place of the rule for the start, the
 * tool listings and the web: of the records of one kind and one name without case, the viewer's own, else the
 * colleague's that comes first, else the system one. `records` come in the order of the library list, agents
 * of one name earliest created first. A record only the platform starts (`isPlatformStarted`) never wins a name.
 */
export function nameWinners<T extends NameCandidate>(
  records: Iterable<T>,
): T[] {
  const winners = new Map<string, T>();
  for (const record of records) {
    if (isPlatformStarted(record.builtinKey)) continue;
    const key = `${record.kind}:${record.name.toLowerCase()}`;
    const current = winners.get(key);
    if (current === undefined || nameRank(record) < nameRank(current))
      winners.set(key, record);
  }
  return [...winners.values()];
}

/** The record a start of `kind` by `name` starts (`nameWinners`); `null` — none, a temporary agent starts. */
export function nameWinner<T extends NameCandidate>(
  records: Iterable<T>,
  kind: RecordKind,
  name: string,
): T | null {
  const key = name.toLowerCase();
  const [winner] = nameWinners(
    [...records].filter(
      (record) => record.kind === kind && record.name.toLowerCase() === key,
    ),
  );
  return winner ?? null;
}

/** The record starts: every start path answers a skill as a missing record (agent-guidance KD-5). */
export function isStartable<T extends { readonly kind: RecordKind }>(
  record: T,
): record is Extract<T, { kind: StartableKind }> {
  return isStartableKind(record.kind);
}

/**
 * One holder of a model and servers: the agent or the deep agent itself (`subagent` `null`), or a
 * subagent. A `null` model is the default chat model, resolved at the start.
 */
export interface ContentPart {
  readonly subagent: string | null;
  /** Where the part lives in the content: `''` for the record itself, `subagents.N` for a subagent. */
  readonly path: string;
  readonly servers: readonly string[];
  readonly model: string | null;
}

/**
 * Every model of the content with its servers: an agent's one, a deep agent's own and its subagents'; a skill
 * and a plugin have none.
 */
export function contentParts(
  body: RecordBody | CreateLibraryBody,
): ContentPart[] {
  if (!isStartable(body)) return [];
  const { servers, model } = body.content;
  const own: ContentPart = { subagent: null, path: '', servers, model };
  if (body.kind === 'agent') return [own];
  return [
    own,
    ...body.content.subagents.map((subagent, index) => ({
      subagent: subagent.name,
      path: `subagents.${index}`,
      servers: subagent.servers,
      model: subagent.model,
    })),
  ];
}

/**
 * Answer of `version(versionId)` (data-model design-agents.md, port `RecordLibrary`): an immutable version
 * a run is started on, with its agent's id and kind and the parsed content, read without a visibility check.
 * A skill never starts, so a run's version is never a skill's.
 */
export type AgentVersion = {
  id: string;
  agentId: string;
  number: number;
  /**
   * The owner of a personal record; `null` — a system record or a plugin's. Only the owner's runs write the
   * memory of a personal self-learning deep agent (plugins AC-15.9); every run writes the others'.
   */
  personalOwnerId: string | null;
} & StartableBody;

/**
 * Answer of `skills(versionIds)`: an immutable version of a skill with the parsed content, its record's id, name,
 * description and owner, read without a visibility check. `draft` — the record has no active version yet: a
 * training wrote it, and no list holds it, so the step names it by this answer.
 */
export type SkillVersion = {
  id: string;
  recordId: string;
  name: string;
  description: string;
  ownerId: string | null;
  draft: boolean;
  number: number;
} & Extract<RecordBody, { kind: 'skill' }>;
