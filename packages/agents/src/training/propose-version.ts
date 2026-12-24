import type { Logger } from '@overture-os/common';
import {
  type AssessedAttempt,
  type Attempt,
  CREATED_SUBAGENT_MAX_RUNS,
  type DeepAgentContent,
  DeepAgentContentSchema,
  HypothesisSchema,
  ModelIdSchema,
  nameWinner,
  NEW_RECORD_OFFER_IN_CHAT,
  ProcedureDefinitionSchema,
  RECORD_MAX_TURNS_MAX,
  RECORD_MAX_TURNS_MIN,
  RECORD_SKILLS_MAX,
  type RecordPin,
  ScriptSchema,
  SessionTaskStatusSchema,
  type SkillDraft,
  SkillDraftSchema,
  type SkillVersion,
  TRAINER_TOOLS,
} from '@overture-os/contracts';
import { roundFailed, roundJudged } from './test-run-phase';
import type {
  AgentTrainingRow,
  AgentVersionRow,
  AgentsRepository,
  ConversationTasksRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { z } from 'zod';

import type { AccessGate } from '../access-gate';
import type {
  AttachableSkill,
  RecordHeader,
  RecordLibrary,
} from '../start/record-library';
import type { InCommitAgentTool, ToolRunResult } from '../tools/tool';
import type { ToolRegistry } from '../tools/tool-registry';
import { FIX_TASK } from './pool';
import { openAttemptOf } from './round-move';
import { trainingBase } from './training-reads';

const PROPOSE_VERSION_TOOL = TRAINER_TOOLS[5];

const ProposeArgsSchema = z.object({
  prompt: z
    .string()
    .optional()
    .describe(
      'The new system prompt of the deep agent; omit to keep the base one',
    ),
  subagentPrompts: z
    .array(z.object({ name: z.string(), prompt: z.string() }))
    .default([])
    .describe(
      'New prompts of subagents by name; a subagent left out keeps its prompt',
    ),
  scripts: z
    .array(ScriptSchema)
    .optional()
    .describe(
      'The full new list of scripts; repeat the base ones to keep them, omit to keep the base list',
    ),
  procedures: z
    .array(ProcedureDefinitionSchema)
    .optional()
    .describe(
      'The full new list of executable procedures; omit to keep the base list. Use only coordinator read scripts and named subagents, with parameter bindings and checked results.',
    ),
  maxTurns: z
    .number()
    .int()
    .min(RECORD_MAX_TURNS_MIN)
    .max(RECORD_MAX_TURNS_MAX)
    .optional()
    .describe(
      `The new turn limit of the deep agent, ${RECORD_MAX_TURNS_MIN}–${RECORD_MAX_TURNS_MAX}; omit to keep the base one. Raise it when a test failed on the turn limit`,
    ),
  model: ModelIdSchema.nullable()
    .optional()
    .describe(
      'The new model of the deep agent, an id from list_models; null — the default chat model; omit to keep the base one',
    ),
  subagentModels: z
    .array(z.object({ name: z.string(), model: ModelIdSchema.nullable() }))
    .default([])
    .describe(
      "New models of subagents by name, ids from list_models (null — the deep agent's model); a subagent left out keeps its model",
    ),
  servers: z
    .array(z.string())
    .optional()
    .describe(
      "The deep agent's own new list of servers, names the user may use; omit to keep the base one",
    ),
  subagentServers: z
    .array(z.object({ name: z.string(), servers: z.array(z.string()) }))
    .default([])
    .describe(
      'New lists of servers of subagents by name, names the user may use; a subagent left out keeps its servers',
    ),
  removeSubagents: z
    .array(z.string())
    .default([])
    .describe(
      "Names of subagents to remove; name them nowhere else in the call, and change the deep agent's prompt so it no longer calls them",
    ),
  newSubagents: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().describe('When to call it'),
        prompt: z.string(),
        servers: z.array(z.string()),
        model: ModelIdSchema.nullable()
          .default(null)
          .describe("An id from list_models; null — the deep agent's model"),
      }),
    )
    .default([])
    .describe(
      `Subagents to add after the kept ones, each only for work no subagent does; name each in the deep agent's prompt so it calls it. A new subagent gets the deep agent's turn limit and ${CREATED_SUBAGENT_MAX_RUNS} runs per run of the deep agent`,
    ),
  skills: z
    .array(z.string())
    .optional()
    .describe(
      "The full new list of the deep agent's preloaded skills by name, in order: a skill of the base keeps its version, another must be one the user may attach; omit to keep the base list",
    ),
  draftSkills: z
    .array(SkillDraftSchema)
    .default([])
    .describe(
      "Training only: skills you write for this version, preloaded by it: a name of a preloaded skill the user may edit, or of the user's own skill when the agent is the user's own, gets a new version of that skill in its place; any other name is a new skill after the list, only for the user's own agent. Nobody else sees them until the user switches the version on",
    ),
  hypothesis: HypothesisSchema.describe(
    'Why the version should be better, for the user who decides on it: observation — what you saw, naming the tasks or numbers of their profiles; change — what you changed; expectedEffect — what should get better and by how much; risk — what could get worse',
  ),
  from: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Training only: the number of an assessed attempt of this round to build the version on; omit to build on the base',
    ),
});
type ProposeArgs = z.infer<typeof ProposeArgsSchema>;

const SUMMARY_TASK = 4;
const { completed, in_progress: inProgress } = SessionTaskStatusSchema.enum;

type ProposeDeps = Parameters<typeof createProposeVersionTool>[0];

/** The first entry that names a subagent the version will not have, as its refusal text, or `null`. */
function unknownSubagent(
  kept: readonly { readonly name: string }[],
  lists: Readonly<Record<string, readonly { readonly name: string }[]>>,
): string | null {
  for (const [field, entries] of Object.entries(lists)) {
    const index = entries.findIndex(
      (entry) => !kept.some((subagent) => subagent.name === entry.name),
    );
    if (index !== -1) return `${field}.${index}.name: no such subagent`;
  }
  return null;
}

/** The first named server on which the user may call no tool now (access-levels KD-2), or `undefined`. */
async function unusableServer(
  deps: Pick<ProposeDeps, 'access' | 'registry'>,
  ownerId: string,
  servers: readonly string[],
): Promise<string | undefined> {
  const [access, tools] = await Promise.all([
    deps.access.tools(ownerId),
    deps.registry.declaredMcpTools(servers),
  ]);
  return servers.find(
    (server) =>
      access.kind === 'owner_disabled' ||
      !tools.some(
        ({ mcp }) => mcp.server === server && mcp.enabled && access.allows(mcp),
      ),
  );
}

/**
 * Why a test run may not propose a version now (create-and-test design-trainer-dialog.md, Flow 4), or `null`:
 * the last round judged whole, and either the automatic fix — a failure in round 1, one version, task 3 in
 * progress — or a request after the summary task is closed; never while a training of the agent runs or after
 * the agent is deleted.
 */
async function testRunRefusal(
  deps: ProposeDeps,
  training: AgentTrainingRow,
  proposed: readonly AgentVersionRow[],
): Promise<string | null> {
  const { tests } = training;
  if (!roundJudged(tests, 1 + proposed.length))
    return 'Propose a version only after every test of the last round is judged.';
  const pool = await deps.sessionTaskRows.list(training.id);
  const status = (number: number) =>
    pool.find((task) => task.number === number)?.status;
  const fix =
    proposed.length === 0 &&
    roundFailed(tests, 1) &&
    status(FIX_TASK) === inProgress;
  if (!fix && status(SUMMARY_TASK) !== completed)
    return 'Propose a version only to fix the failures of the first round or on a request of the user after the summary.';
  const unfinished = await deps.trainingRows.unfinishedOf(training.agentId);
  const running = unfinished.find((row) => row.description === null);
  if (running !== undefined)
    return `Tell the user that a training of this agent is running, started at ${running.roundStartedAt.toISOString()}, and no version can be proposed until it ends. This request is not kept: the user must ask again after the training ends.`;
  if ((await deps.agentRows.findAny(training.agentId))?.deletedAt != null)
    return 'The agent was deleted: no version can be proposed.';
  return null;
}

/** The open attempt of a training's latest round a version is proposed for, and the attempt it builds on, if any. */
type ProposalAttempt =
  | {
      readonly kind: 'open';
      readonly attempt: Attempt;
      readonly from: AssessedAttempt | null;
    }
  | { readonly kind: 'refused'; readonly text: string };

/**
 * The round's open attempt, when it has no version yet, and the attempt `from` names: an assessed attempt of the same
 * round. Otherwise the refusal for the model.
 */
function proposalAttempt(
  training: Pick<AgentTrainingRow, 'round' | 'attempts'>,
  from: number | undefined,
): ProposalAttempt {
  const open = openAttemptOf(training);
  if (open === undefined)
    return {
      kind: 'refused',
      text: 'There is no open attempt: a version is proposed only for an attempt the platform opened.',
    };
  if (open.versionId !== null)
    return {
      kind: 'refused',
      text: `Attempt ${open.number} has its version already.`,
    };
  if (from === undefined) return { kind: 'open', attempt: open, from: null };
  const built = training.attempts.find(
    (attempt) => attempt.round === training.round && attempt.number === from,
  );
  return built === undefined || built.outcome === null
    ? {
        kind: 'refused',
        text: `from: ${from} is not an assessed attempt of this round.`,
      }
    : { kind: 'open', attempt: open, from: built };
}

/** The preloaded skills of a proposed version, or the first name no skill answers. */
type ProposedSkills =
  | { readonly kind: 'pins'; readonly pins: RecordPin[] }
  | { readonly kind: 'unknown'; readonly name: string };

/**
 * The pairs of a proposed version for the skills named in order: a name of a skill the base pins keeps that pair;
 * else the name rule picks among the skills the user may attach to the agent, ranked by his list (`listed`) —
 * a skill his list does not hold ranks as a system one — at the version a new pair pins.
 */
function proposedSkills(input: {
  readonly names: readonly string[];
  readonly basePins: readonly RecordPin[];
  readonly baseSkills: readonly {
    readonly id: string;
    readonly name: string;
  }[];
  readonly attachable: readonly AttachableSkill[];
  readonly listed: readonly RecordHeader[];
}): ProposedSkills {
  const candidates = input.attachable.map((skill) => {
    const header = input.listed.find((each) => each.id === skill.recordId);
    return {
      ...skill,
      kind: 'skill' as const,
      builtinKey: header?.builtinKey ?? null,
      mine: header?.mine ?? false,
      author: header?.author ?? null,
    };
  });
  const pins: RecordPin[] = [];
  for (const name of input.names) {
    const key = name.toLowerCase();
    const based = input.baseSkills.find(
      (skill) => skill.name.toLowerCase() === key,
    );
    const pin =
      input.basePins.find((each) => each.versionId === based?.id) ??
      toPin(nameWinner(candidates, 'skill', name));
    if (pin === undefined) return { kind: 'unknown', name };
    pins.push(pin);
  }
  return { kind: 'pins', pins };
}

/** A draft and the record it writes a new version of; `null` — a new draft record. */
type DraftTarget = {
  readonly draft: SkillDraft;
  readonly recordId: string | null;
};

/**
 * What each draft writes, or the refusal of the first that may not be written. A name of a base skill the user may
 * edit — his own or his draft — is a new version of it; a name of his own skill outside the base, the same, only
 * when the agent is his own; any other name is a new record, only for his own agent and under a name none of his
 * records holds.
 */
function draftTargets(input: {
  readonly drafts: readonly SkillDraft[];
  readonly baseSkills: readonly Pick<
    SkillVersion,
    'recordId' | 'name' | 'ownerId' | 'draft'
  >[];
  readonly listed: readonly RecordHeader[];
  readonly ownerId: string;
  readonly agentId: string;
}):
  | { readonly kind: 'targets'; readonly targets: DraftTarget[] }
  | { readonly kind: 'refused'; readonly text: string } {
  const mine = input.listed.filter((header) => header.mine);
  const ownAgent = mine.some((header) => header.id === input.agentId);
  const named = (name: string) => (each: { readonly name: string }) =>
    each.name.toLowerCase() === name.toLowerCase();
  const refused = (text: string) => ({ kind: 'refused' as const, text });
  const targets: DraftTarget[] = [];
  for (const draft of input.drafts) {
    const { name } = draft;
    if (input.drafts.filter(named(name)).length > 1)
      return refused(`draftSkills: skill ${name} is drafted more than once.`);
    const based = input.baseSkills.find(named(name));
    const own = mine.find(
      (header) => header.kind === 'skill' && named(name)(header),
    );
    if (based !== undefined) {
      const editable =
        mine.some((header) => header.id === based.recordId) ||
        (based.draft && based.ownerId === input.ownerId);
      if (!editable)
        return refused(
          `draftSkills: skill ${name} is not the user's: no new version of it can be written.`,
        );
      targets.push({ draft, recordId: based.recordId });
    } else if (own !== undefined) {
      if (!ownAgent)
        return refused(
          `draftSkills: skill ${name} cannot be attached to this agent.`,
        );
      targets.push({ draft, recordId: own.id });
    } else {
      if (!ownAgent)
        return refused(
          `draftSkills: a new skill ${name} can be added only to the user's own agent.`,
        );
      if (mine.some(named(name)))
        return refused(
          `draftSkills: the name ${name} is taken by a record of the user.`,
        );
      targets.push({ draft, recordId: null });
    }
  }
  return { kind: 'targets', targets };
}

/** The pairs with each written draft's pair in its record's place, or after them for a record they do not pin. */
function draftedPins(
  pins: readonly RecordPin[],
  written: readonly RecordPin[],
): RecordPin[] {
  const result = [...pins];
  for (const pin of written) {
    const index = result.findIndex((each) => each.recordId === pin.recordId);
    if (index === -1) result.push(pin);
    else result[index] = pin;
  }
  return result;
}

function toPin(skill: AttachableSkill | null): RecordPin | undefined {
  return skill === null
    ? undefined
    : { recordId: skill.recordId, versionId: skill.versionId };
}

// The failed insert aborted the transaction: the throw rolls the call's savepoint back, the call ends a tool error.
function numberTaken(): Error {
  return new Error(
    'A concurrent save took the version number; propose the version again.',
  );
}

/** The deep agent content of an assessed attempt's version. */
async function versionContent(
  deps: Pick<ProposeDeps, 'agentRows'>,
  attempt: AssessedAttempt,
): Promise<DeepAgentContent> {
  const version = await deps.agentRows.findVersion(attempt.versionId);
  if (version === undefined)
    throw new Error(`Version ${attempt.versionId} is not found`);
  return DeepAgentContentSchema.parse(version.content);
}

/**
 * `propose_version`, the trainer's proposal (design-training.md, KD-1): a new version of the trained agent — the one
 * it builds on with new prompts, models, servers, subagents, scripts, procedures, preloaded skills and turn limit —
 * created inactive with its hypothesis, together with the drafts of skills it preloads, in one commit. In a training
 * it is the version of the round's open attempt, written into that attempt.
 */
export function createProposeVersionTool(deps: {
  readonly trainingRows: Pick<
    TrainingsRepository,
    'find' | 'unfinishedOf' | 'update'
  >;
  readonly agentRows: Pick<
    AgentsRepository,
    | 'findVersion'
    | 'trainingVersions'
    | 'findAny'
    | 'createVersion'
    | 'insertDraft'
  >;
  readonly sessionTaskRows: Pick<ConversationTasksRepository, 'list'>;
  readonly access: Pick<AccessGate, 'chatModels' | 'tools'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
  readonly library: Pick<RecordLibrary, 'skills' | 'attachableSkills'>;
  readonly logger: Logger;
}): InCommitAgentTool<ProposeArgs> {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  return {
    name: PROPOSE_VERSION_TOOL,
    description:
      "Propose a new version of the trained agent with your hypothesis: new prompts, models and servers of the deep agent and its subagents by name, subagents removed and added, the full new lists of scripts, procedures and preloaded skills, in a training drafts of skills, and the deep agent's turn limit; everything else stays as in the version it builds on. The version is created inactive; a person decides whether to switch it on. In a training it is the version of the open attempt, one per attempt, built on the base or on an assessed attempt of this round named by from; in a test run each round builds its version from the latest one.",
    argsSchema: ProposeArgsSchema,
    mode: 'in_commit',
    loggedArgs: (args) => ({
      promptChars: typeof args.prompt === 'string' ? args.prompt.length : null,
      subagentPrompts: Array.isArray(args.subagentPrompts)
        ? args.subagentPrompts.length
        : null,
      scripts: Array.isArray(args.scripts) ? args.scripts.length : null,
      procedures: Array.isArray(args.procedures)
        ? args.procedures.length
        : null,
      maxTurns: typeof args.maxTurns === 'number' ? args.maxTurns : null,
      model: typeof args.model === 'string' ? args.model : null,
      subagentModels: Array.isArray(args.subagentModels)
        ? args.subagentModels.length
        : null,
      servers: Array.isArray(args.servers) ? args.servers.length : null,
      subagentServers: Array.isArray(args.subagentServers)
        ? args.subagentServers.length
        : null,
      removeSubagents: Array.isArray(args.removeSubagents)
        ? args.removeSubagents.length
        : null,
      newSubagents: Array.isArray(args.newSubagents)
        ? args.newSubagents.length
        : null,
      skills: Array.isArray(args.skills) ? args.skills.length : null,
      draftSkills: Array.isArray(args.draftSkills)
        ? args.draftSkills.length
        : null,
      from: typeof args.from === 'number' ? args.from : null,
    }),
    async execute({ args, caller, callId }) {
      const base = await trainingBase(deps, caller);
      if ('kind' in base) return base;
      const { training } = base;
      const refused = (text: string): ToolRunResult => {
        logger.info('trainer proposal refused', {
          trainingId: training.id,
          callId,
        });
        return { kind: 'refused', reason: 'invalid_arguments', text };
      };
      let content: DeepAgentContent;
      let attempt: Attempt | undefined;
      if (training.description === null) {
        const open = proposalAttempt(training, args.from);
        if (open.kind === 'refused') return refused(open.text);
        attempt = open.attempt;
        content =
          open.from === null
            ? base.content
            : await versionContent(deps, open.from);
      } else {
        if (args.from !== undefined)
          return refused('from: only a training builds on an attempt.');
        if (args.draftSkills.length > 0)
          return refused(
            'draftSkills: a test run cannot write skills; name skills the user may attach in skills.',
          );
        const proposed = await deps.agentRows.trainingVersions(training.id);
        const refusal = await testRunRefusal(deps, training, proposed);
        if (refusal !== null) return refused(refusal);
        // A test run builds each version from its latest one, which `trainingBase` reads.
        content = base.content;
      }
      const removed = args.removeSubagents.find(
        (name) => !content.subagents.some((subagent) => subagent.name === name),
      );
      if (removed !== undefined)
        return refused(`removeSubagents: no such subagent ${removed}`);
      if (
        content.finalSubagent !== null &&
        args.removeSubagents.includes(content.finalSubagent)
      )
        return refused(
          `removeSubagents: ${content.finalSubagent} writes the final answer and cannot be removed`,
        );
      const kept = content.subagents.filter(
        (subagent) => !args.removeSubagents.includes(subagent.name),
      );
      const unknown = unknownSubagent(kept, {
        subagentPrompts: args.subagentPrompts,
        subagentModels: args.subagentModels,
        subagentServers: args.subagentServers,
      });
      if (unknown !== null) return refused(unknown);
      const servers = [
        ...new Set([
          ...(args.servers ?? []),
          ...args.subagentServers.flatMap((entry) => entry.servers),
          ...args.newSubagents.flatMap((added) => added.servers),
        ]),
      ];
      const unusable =
        servers.length === 0
          ? undefined
          : await unusableServer(deps, caller.ownerId, servers);
      if (unusable !== undefined)
        return refused(
          `Server ${unusable} is not available to the user: name only servers the user may use.`,
        );
      const models = [
        args.model,
        ...args.subagentModels.map((entry) => entry.model),
        ...args.newSubagents.map((added) => added.model),
      ].filter((model): model is string => typeof model === 'string');
      if (models.length > 0) {
        const available = new Set(
          (await deps.access.chatModels(caller.ownerId)).map(
            (model) => model.id,
          ),
        );
        const missing = models.find((model) => !available.has(model));
        if (missing !== undefined)
          return refused(
            `Model ${missing} is not available to the user: pick one from list_models.`,
          );
      }
      let skills = content.skills;
      let drafts: DraftTarget[] = [];
      if (args.skills !== undefined || args.draftSkills.length > 0) {
        const [baseSkills, attachable] = await Promise.all([
          deps.library.skills(content.skills.map((pin) => pin.versionId)),
          args.skills === undefined
            ? []
            : deps.library.attachableSkills(caller.ownerId, training.agentId),
        ]);
        const planned = draftTargets({
          drafts: args.draftSkills,
          baseSkills,
          listed: caller.listed,
          ownerId: caller.ownerId,
          agentId: training.agentId,
        });
        if (planned.kind === 'refused') return refused(planned.text);
        drafts = planned.targets;
        if (args.skills !== undefined) {
          // A new draft named in skills has no record yet: its written pair takes its place below.
          const newDrafts = new Set(
            drafts.flatMap(({ draft, recordId }) =>
              recordId === null ? [draft.name.toLowerCase()] : [],
            ),
          );
          const proposed = proposedSkills({
            names: args.skills.filter(
              (name) => !newDrafts.has(name.toLowerCase()),
            ),
            basePins: content.skills,
            baseSkills,
            attachable,
            listed: caller.listed,
          });
          if (proposed.kind === 'unknown') {
            const names = [
              ...new Set(
                [...baseSkills, ...attachable].map((skill) => skill.name),
              ),
            ].sort((a, b) => a.localeCompare(b));
            return refused(
              `skills: skill ${proposed.name} is not found or cannot be attached to this agent; skills you may name: ${names.join(', ') || 'none'}.`,
            );
          }
          skills = proposed.pins;
        }
        const added = drafts.filter(
          ({ recordId }) =>
            recordId === null ||
            !skills.some((pin) => pin.recordId === recordId),
        ).length;
        if (skills.length + added > RECORD_SKILLS_MAX)
          return refused(
            `skills: a version preloads at most ${RECORD_SKILLS_MAX} skills, drafts included.`,
          );
      }
      const parsed = DeepAgentContentSchema.safeParse({
        ...content,
        prompt: args.prompt ?? content.prompt,
        model: args.model === undefined ? content.model : args.model,
        servers: args.servers ?? content.servers,
        subagents: [
          ...kept.map((subagent) => {
            const entryOf = <T extends { readonly name: string }>(
              entries: readonly T[],
            ) => entries.find((entry) => entry.name === subagent.name);
            const model = entryOf(args.subagentModels);
            return {
              ...subagent,
              prompt: entryOf(args.subagentPrompts)?.prompt ?? subagent.prompt,
              model: model === undefined ? subagent.model : model.model,
              servers:
                entryOf(args.subagentServers)?.servers ?? subagent.servers,
            };
          }),
          ...args.newSubagents.map((added) => ({
            ...added,
            maxTurns: args.maxTurns ?? content.maxTurns,
            maxRuns: CREATED_SUBAGENT_MAX_RUNS,
          })),
        ],
        scripts: args.scripts ?? content.scripts,
        procedures: args.procedures ?? content.procedures,
        maxTurns: args.maxTurns ?? content.maxTurns,
        skills,
      });
      if (!parsed.success) return refused(z.prettifyError(parsed.error));
      const written: (RecordPin & { readonly draft: 'new' | 'version' })[] = [];
      for (const { draft, recordId } of drafts) {
        const { name, description, ...skillContent } = draft;
        if (recordId === null) {
          const inserted = await deps.agentRows.insertDraft({
            ownerId: caller.ownerId,
            name,
            description,
            offerInChat: NEW_RECORD_OFFER_IN_CHAT,
            kind: 'skill',
            content: skillContent,
            trainingId: training.id,
          });
          written.push({
            recordId: inserted.id,
            versionId: inserted.versionId,
            draft: 'new',
          });
        } else {
          const version = await deps.agentRows.createVersion({
            agentId: recordId,
            content: skillContent,
            trainingId: training.id,
            hypothesis: null,
          });
          if (version.outcome === 'number_taken') throw numberTaken();
          written.push({ recordId, versionId: version.id, draft: 'version' });
        }
      }
      const pins = draftedPins(
        parsed.data.skills,
        written.map(({ recordId, versionId }) => ({ recordId, versionId })),
      );
      const created = await deps.agentRows.createVersion({
        agentId: training.agentId,
        content: { ...parsed.data, skills: pins },
        trainingId: training.id,
        hypothesis: args.hypothesis,
      });
      if (created.outcome === 'number_taken') throw numberTaken();
      if (attempt !== undefined)
        await deps.trainingRows.update(training.id, {
          attempts: training.attempts.map((each) =>
            each === attempt ? { ...each, versionId: created.id } : each,
          ),
        });
      logger.info('trainer proposed a version', {
        trainingId: training.id,
        agentId: training.agentId,
        round: training.round,
        attempt: attempt?.number ?? null,
        from: args.from ?? null,
        versionNumber: created.number,
        prompts:
          (args.prompt === undefined ? 0 : 1) + args.subagentPrompts.length,
        scripts: parsed.data.scripts.length,
        procedures: parsed.data.procedures.length,
        maxTurns: parsed.data.maxTurns,
        model: parsed.data.model,
        subagentModels: args.subagentModels.length,
        subagents: parsed.data.subagents.length,
        removedSubagents: args.removeSubagents.length,
        newSubagents: args.newSubagents.length,
        skills: pins.length,
        skillRecordIds: pins.map((pin) => pin.recordId),
        draftSkills: written.map(({ recordId, draft }) => ({
          recordId,
          draft,
        })),
        callId,
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: `Version ${created.number} proposed; it is not active.`,
      };
    },
  };
}
