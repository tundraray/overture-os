import type { Logger } from '@overture-os/common';
import {
  CREATED_SUBAGENT_MAX_RUNS,
  DeepAgentContentSchema,
  ModelIdSchema,
  ProcedureDefinitionSchema,
  RECORD_MAX_TURNS_MAX,
  RECORD_MAX_TURNS_MIN,
  ScriptSchema,
  SessionTaskStatusSchema,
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
import type { InCommitAgentTool, ToolRunResult } from '../tools/tool';
import type { ToolRegistry } from '../tools/tool-registry';
import { FIX_TASK } from './pool';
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
  changes: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .describe('What changed and why, for the user who decides on the version'),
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
  if ((await deps.trainingRows.running(training.agentId))?.description === null)
    return 'A training of this agent is running: no version can be proposed until it ends.';
  if ((await deps.agentRows.findAny(training.agentId))?.deletedAt != null)
    return 'The agent was deleted: no version can be proposed.';
  return null;
}

/**
 * `propose_version`, the trainer's proposal (design-training.md, KD-1): the one new
 * version of the trained agent — the base one with new prompts, models, servers, subagents, scripts, procedures and turn limit — created inactive with its changes.
 */
export function createProposeVersionTool(deps: {
  readonly trainingRows: Pick<
    TrainingsRepository,
    'find' | 'running' | 'setProposedVersion'
  >;
  readonly agentRows: Pick<
    AgentsRepository,
    'findVersion' | 'trainingVersions' | 'findAny' | 'createVersion'
  >;
  readonly sessionTaskRows: Pick<ConversationTasksRepository, 'list'>;
  readonly access: Pick<AccessGate, 'chatModels' | 'tools'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
  readonly logger: Logger;
}): InCommitAgentTool<ProposeArgs> {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  return {
    name: PROPOSE_VERSION_TOOL,
    description:
      "Propose the one new version of the trained agent: new prompts, models and servers of the deep agent and its subagents by name, subagents removed and added, the full new lists of scripts and procedures and the deep agent's turn limit; everything else stays as in the base version. The version is created inactive; a person decides whether to switch it on. One proposal per round; in a test run each round builds its version from the latest one.",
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
      // A test run builds each version from its latest one, which `trainingBase` reads (KD-7).
      const { content } = base;
      // One version per round of a training (trainer-continue design-server.md, KD-4).
      if (training.description === null) {
        if (training.proposedVersionId !== null)
          return refused('This round has proposed its version already.');
      } else {
        const proposed = await deps.agentRows.trainingVersions(training.id);
        const refusal = await testRunRefusal(deps, training, proposed);
        if (refusal !== null) return refused(refusal);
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
      });
      if (!parsed.success) return refused(z.prettifyError(parsed.error));
      const created = await deps.agentRows.createVersion({
        agentId: training.agentId,
        content: parsed.data,
        trainingId: training.id,
        changes: args.changes,
      });
      // The failed insert aborted the transaction: the throw rolls the call's savepoint back, the call ends a tool error.
      if (created.outcome === 'number_taken')
        throw new Error(
          'A concurrent save took the version number; propose the version again.',
        );
      if (
        training.description === null &&
        !(await deps.trainingRows.setProposedVersion(training.id, created.id))
      )
        throw new Error(
          `Training ${training.id} got a second version in one round`,
        );
      logger.info('trainer proposed a version', {
        trainingId: training.id,
        agentId: training.agentId,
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
