import {
  HttpException,
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';

import {
  done,
  inRootLaunchSet,
  McpAccounts,
  McpRegistry,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
  type OutsideAgentTool,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  CREATED_SUBAGENT_MAX_RUNS,
  CreateRecordBodySchema,
  CriteriaSchema,
  DEEP_AGENT_SUBAGENTS_MAX,
  DEEP_AGENT_SUBAGENTS_MIN,
  DeepAgentContentSchema,
  IdSchema,
  isStartableKind,
  nameWinners,
  RECORD_MAX_TURNS_MIN,
  TEST_RUN_TESTS_MAX,
  TEST_RUN_TOOLS,
  TEST_TEXT_MAX_CHARS,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TrainingSkillUnavailableErrorSchema,
  type TestRunPlan,
  type TrainerOfferCard,
} from '@overture-os/contracts';
import { TrainingsRepository, type TrainingRow } from '@overture-os/db';

import { errorCodeOf } from '../common';
import {
  LibraryChatService,
  recordListText,
  type ChatContext,
  type ChatReview,
} from '../library';
import { chatContextOf, refusalOf } from '../library/api';
import { SettingsService } from '../settings';

import { TrainingService } from './training.service';

const [
  LIBRARY_OVERVIEW_TOOL,
  OFFER_AGENT_TOOL,
  PROPOSE_PLAN_TOOL,
  CREATE_AGENT_TOOL,
  ACTIVATE_VERSION_TOOL,
] = TEST_RUN_TOOLS;

/** The longest reason of an offer: one or two sentences. */
const OFFER_WHY_MAX = 500;

const [, deepAgentBodySchema] = CreateRecordBodySchema.options;
const content = DeepAgentContentSchema.shape;
const subagent = content.subagents.element.shape;

/** The fields of the deep agent the model gives; everything else is set by code. */
interface AgentFields {
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly servers: readonly string[];
  readonly subagents: readonly {
    readonly name: string;
    readonly description: string;
    readonly prompt: string;
    readonly servers: readonly string[];
  }[];
}

/** The deep agent's content from the model's fields, unchecked. */
function contentOf(fields: AgentFields, maxTurns: number) {
  return {
    prompt: fields.prompt,
    servers: [...fields.servers],
    model: null,
    maxTurns,
    subagents: fields.subagents.map((member) => ({
      ...member,
      servers: [...member.servers],
      model: null,
      maxTurns,
      maxRuns: CREATED_SUBAGENT_MAX_RUNS,
    })),
    finalSubagent: null,
  };
}

const CreateAgentArgsShape = z.object({
  name: deepAgentBodySchema.shape.name.describe('The agent name of the plan'),
  description: deepAgentBodySchema.shape.description.describe(
    'When to use the agent, one or two sentences',
  ),
  prompt: content.prompt,
  servers: content.servers.describe(
    'Names of servers of the plan the agent itself needs',
  ),
  subagents: z
    .array(
      z.object({
        name: subagent.name,
        description: subagent.description.describe('When to call it'),
        prompt: subagent.prompt,
        servers: subagent.servers.describe(
          'Names of servers of the plan this subagent needs',
        ),
      }),
    )
    .min(DEEP_AGENT_SUBAGENTS_MIN)
    .max(DEEP_AGENT_SUBAGENTS_MAX),
});

type CreateAgentArgs = z.infer<typeof CreateAgentArgsShape>;

/** The deep agent's own rules — repeated or reserved subagent names — asked of the contract, with its paths. */
const CreateAgentArgsSchema = CreateAgentArgsShape.superRefine((args, ctx) => {
  const checked = DeepAgentContentSchema.safeParse(
    contentOf(args, RECORD_MAX_TURNS_MIN),
  );

  if (checked.success) return;

  for (const issue of checked.error.issues) {
    if (issue.code === 'custom') {
      ctx.addIssue({
        code: 'custom',
        path: issue.path,
        message: issue.message,
      });
    }
  }
});

const ActivateVersionArgsSchema = z.object({
  version: z
    .number()
    .int()
    .min(1)
    .describe('The number of a checked version of the agent'),
});

type ActivateVersionArgs = z.infer<typeof ActivateVersionArgsSchema>;

/** The refusals of `activate_version` by the API's code, in the trainer's words. */
const ACTIVATION_REFUSALS: Readonly<Record<string, string>> = {
  TRAINING_NOT_ACTIVATABLE:
    'This version cannot be made active: no check has assessed it on every task, or it is active already.',
  TRAINING_FORBIDDEN: 'The user has no right to activate versions.',
  TRAINING_NOT_FOUND: 'The user has no access to this conversation any more.',
  RECORD_NOT_FOUND: 'The agent is not created yet or was deleted.',
};

/** The refusal of `activate_version` in the trainer's words; `undefined` — the error is no refusal of its checks. */
function activationRefusal(error: unknown): string | undefined {
  if (error instanceof HttpException) {
    const unavailable = TrainingSkillUnavailableErrorSchema.safeParse(
      error.getResponse(),
    );

    if (unavailable.success) {
      return `The skill "${unavailable.data.skill}" is deleted or no longer available to the user for this agent: propose a version without it, or tell the user.`;
    }
  }

  return ACTIVATION_REFUSALS[errorCodeOf(error)];
}

const ProposePlanArgsSchema = z.object({
  name: deepAgentBodySchema.shape.name.describe(
    'The name of the new agent, unique among the user’s records',
  ),
  description: deepAgentBodySchema.shape.description.describe(
    'One sentence: what the agent does',
  ),
  servers: content.servers.describe(
    'Names of servers from library_overview the agent and its subagents will need',
  ),
  tests: z
    .array(
      z.object({
        task: z
          .string()
          .trim()
          .min(1)
          .max(TEST_TEXT_MAX_CHARS)
          .describe('A task the user could give the agent'),
        criteria: CriteriaSchema.describe(
          'What a good answer to the task must hold: each one checkable statement about the substance of the answer',
        ),
      }),
    )
    .min(1)
    .max(TEST_RUN_TESTS_MAX),
});

type ProposePlanArgs = z.infer<typeof ProposePlanArgsSchema>;

const OfferAgentArgsSchema = z.object({
  agentId: IdSchema.describe(
    'The id of the agent, as library_overview lists it',
  ),
  why: z
    .string()
    .trim()
    .min(1)
    .max(OFFER_WHY_MAX)
    .describe('One or two sentences: how this agent fits the task'),
});

type OfferAgentArgs = z.infer<typeof OfferAgentArgsSchema>;

const NoArgsSchema = z.object({}).strict();

const LIBRARY_OVERVIEW_DESCRIPTION =
  'List the agents the user can start from the chat — id, kind, name, whose, sharing, description — then the MCP servers he may use with the tools he has the right to call.';

const OFFER_AGENT_DESCRIPTION =
  'Offer the user, on a card, one agent from library_overview that already does what he needs, with one or two sentences on how it fits. Only before the plan. The user takes it or refuses it, with or without a comment.';

const PROPOSE_PLAN_DESCRIPTION = [
  `Show the user, on a card, the plan of the new agent: its name, one sentence on what it does, the servers from library_overview it needs and 1 to ${TEST_RUN_TESTS_MAX} tests.`,
  'Each test is a task the user could give the agent and the criteria of a good answer; every example task from the description is a test.',
  'The user confirms the plan, or refuses it, with or without a comment on what to change.',
].join(' ');

const CREATE_AGENT_DESCRIPTION = [
  'Create the new deep agent exactly by the plan the user confirmed, once:',
  `the plan's name, its description, a prompt, servers of the plan, and ${DEEP_AGENT_SUBAGENTS_MIN} to ${DEEP_AGENT_SUBAGENTS_MAX} subagents (name, when to call it,`,
  'prompt, servers of the plan); the platform sets the rest. It becomes the user’s private record;',
  'check its version 1 with check_versions. A refusal names the field and the rule: fix it and call again.',
].join('\n');

const NOT_LAUNCHABLE =
  'agentId: no such agent among those library_overview lists.';

/** Who calls a tool: the trainer, whose id is the test run's, and its starter. */
interface Caller {
  readonly agentId: string;
  readonly ownerId: string;
}

interface Prepared {
  readonly context: ChatContext;
  readonly reviewed: ChatReview;
}

/**
 * Why the agent may not be created by these arguments now, or `null`: once, by the plan the user
 * confirmed, with the plan's name and only the plan's servers.
 */
function planRefusal(row: TrainingRow, args: CreateAgentArgs): string | null {
  const { plan } = row;
  if (row.agentId !== null) return 'The agent is created already.';
  if (plan === null) {
    return 'The user confirmed no plan yet: send it with propose_plan.';
  }
  if (args.name !== plan.name) {
    return `name: the plan names the agent ${plan.name}.`;
  }

  const outside = [
    ...args.servers,
    ...args.subagents.flatMap((member) => member.servers),
  ].filter((server) => !plan.servers.includes(server));

  return outside.length === 0
    ? null
    : `servers: ${[...new Set(outside)].join(', ')} not in the plan.`;
}

/**
 * The tools of a trainer that creates a new agent: `library_overview` reads; `offer_agent` and `propose_plan` run
 * only once the user approved their cards: the second writes the plan with its tests;
 * `create_agent` builds exactly that plan. The name and the servers are checked by the rules of `create_record` on
 * behalf of the starter outside the transaction; the test run's row is written in the step's commit.
 */
@Injectable()
export class TestRunTools implements OnModuleInit {
  private readonly logger: Logger;

  private readonly libraryOverview: OutsideAgentTool<Record<string, never>> = {
    name: LIBRARY_OVERVIEW_TOOL,
    readOnly: true,
    description: LIBRARY_OVERVIEW_DESCRIPTION,
    argsSchema: NoArgsSchema,
    mode: 'outside',
    execute: async ({ caller }) => {
      const [records, servers] = await Promise.all([
        this.launchable(caller.ownerId),
        this.accounts.usableTools(caller.ownerId),
      ]);

      return done(recordListText(records, servers));
    },
  };

  private readonly offerAgent: InCommitAgentTool<
    OfferAgentArgs,
    Awaited<ReturnType<TestRunTools['launchableAgent']>>
  > = {
    name: OFFER_AGENT_TOOL,
    description: OFFER_AGENT_DESCRIPTION,
    argsSchema: OfferAgentArgsSchema,
    mode: 'in_commit',
    loggedArgs: ({ agentId }) => ({ agentId }),
    confirmation: {
      kind: TRAINER_OFFER_CONFIRMATION,
      editableArgs: false,
      review: async ({ agentId, why }, caller) => {
        if ((await this.trainingRow(caller.agentId)).plan !== null) {
          return refused('An agent can be offered only before the plan.');
        }

        const agent = await this.launchableAgent(caller.ownerId, agentId);
        if (agent === undefined) return refused(NOT_LAUNCHABLE);

        const { id, kind, name, description } = agent;
        return {
          kind: 'card',
          content: {
            agent: { id, kind, name, description },
            why,
          } satisfies TrainerOfferCard,
        };
      },
    },
    // The agent may have gone while the card waited.
    prepare: ({ args, caller }) =>
      this.launchableAgent(caller.ownerId, args.agentId),
    execute: async ({ args, caller, callId, prepared }) => {
      if (prepared === undefined) return refused(NOT_LAUNCHABLE);

      this.logger.info('agent taken', {
        testRunId: caller.agentId,
        callId,
        agentId: args.agentId,
      });

      return done(
        `The user took the ${prepared.kind} ${prepared.name} (${args.agentId}): say so in your final answer with its name and id. There is nothing to create.`,
      );
    },
  };

  private readonly proposePlan: InCommitAgentTool<ProposePlanArgs> = {
    name: PROPOSE_PLAN_TOOL,
    description: PROPOSE_PLAN_DESCRIPTION,
    argsSchema: ProposePlanArgsSchema,
    mode: 'in_commit',
    // The plan may carry the user's data: only its size goes to the log.
    loggedArgs: (args) => ({
      servers: args.servers.length,
      tests: args.tests.length,
    }),
    confirmation: {
      kind: TRAINER_PLAN_CONFIRMATION,
      editableArgs: false,
      review: async (args, caller) => {
        if ((await this.trainingRow(caller.agentId)).agentId !== null) {
          return refused('The plan cannot change any more.');
        }

        // The name and the servers by the rules of `create_record`; the subagent only fills the content's minimum.
        const { reviewed } = await this.review(caller, {
          name: args.name,
          description: args.description,
          prompt: args.description,
          servers: args.servers,
          subagents: [
            {
              name: 'worker',
              description: args.description,
              prompt: args.description,
              servers: [],
            },
          ],
        });

        return reviewed.outcome === 'refused'
          ? refusalOf(reviewed)
          : { kind: 'card', content: args satisfies TestRunPlan };
      },
    },
    execute: async ({ args: plan, caller, callId }) => {
      await this.trainings.update(caller.agentId, { plan });

      this.logger.info('plan confirmed', {
        testRunId: caller.agentId,
        callId,
        tests: plan.tests.length,
      });

      return done(
        'The user confirmed the plan: create the agent by it now with create_agent.',
      );
    },
  };

  private readonly createAgent: InCommitAgentTool<CreateAgentArgs, Prepared> = {
    name: CREATE_AGENT_TOOL,
    description: CREATE_AGENT_DESCRIPTION,
    argsSchema: CreateAgentArgsSchema,
    mode: 'in_commit',
    // The prompts are the user's data: only the name goes to the log.
    loggedArgs: ({ name }) => ({ name }),
    prepare: ({ args, caller }) => this.review(caller, args),
    execute: async ({ args, caller, callId, prepared }) => {
      const call = {
        ownerId: caller.ownerId,
        testRunId: caller.agentId,
        callId,
      };

      const row = await this.trainingRow(caller.agentId);
      const refusal = planRefusal(row, args);
      if (refusal !== null) {
        this.logger.info('create agent refused', { ...call, reason: 'plan' });
        return refused(refusal);
      }

      const saved =
        prepared.reviewed.outcome === 'refused'
          ? prepared.reviewed
          : await this.chatLibrary.saveChatChange(
              prepared.context,
              prepared.reviewed.card,
            );

      if (saved.outcome === 'refused') return refusalOf(saved);

      const { recordId } = saved;
      await this.trainings.update(row.id, { agentId: recordId });

      this.logger.info('agent created', { ...call, recordId });
      return done(
        `Created: the deep agent ${recordId}, version 1. Check it now with check_versions.`,
      );
    },
  };

  private readonly activateVersion: OutsideAgentTool<ActivateVersionArgs> = {
    name: ACTIVATE_VERSION_TOOL,
    description:
      "Make a checked version the agent's active version: the agent's new runs start on it. Call it when the user asks, or on your own after a check when a version passed every test and is better or cheaper than the active one; name the version and why in your answer.",
    argsSchema: ActivateVersionArgsSchema,
    mode: 'outside',
    execute: async ({ args, caller, callId }) => {
      const call = { testRunId: caller.agentId, callId, version: args.version };

      try {
        const activated = await this.training.activate(
          await this.training.actorOf(caller.ownerId),
          caller.agentId,
          args.version,
        );

        this.logger.info('version activated', call);
        return done(`Version ${activated.version} is active.`);
      } catch (error) {
        const text = activationRefusal(error);
        if (text === undefined) throw error;

        this.logger.info('activation refused', {
          ...call,
          reason: errorCodeOf(error),
        });

        return refused(text);
      }
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(McpAccounts) private readonly accounts: McpAccounts,
    @Inject(McpRegistry) private readonly mcpRegistry: McpRegistry,
    private readonly chatLibrary: LibraryChatService,
    private readonly settings: SettingsService,
    private readonly training: TrainingService,
    private readonly trainings: TrainingsRepository,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'training.test_run_tools' });
  }

  onModuleInit(): void {
    this.registry.register(this.libraryOverview);
    this.registry.register(this.offerAgent);
    this.registry.register(this.proposePlan);
    this.registry.register(this.createAgent);
    this.registry.register(this.activateVersion);
  }

  /** The training of a trainer, which has its id. */
  private async trainingRow(trainerId: string): Promise<TrainingRow> {
    const row = await this.trainings.find(trainerId);
    if (row === undefined) {
      throw new Error(`Trainer ${trainerId} has no training row`);
    }

    return row;
  }

  /** The check of a deep agent by the rules of `create_record` on behalf of the starter, without a write. */
  private async review(caller: Caller, fields: AgentFields): Promise<Prepared> {
    const [context, settings] = await Promise.all([
      chatContextOf(
        this.chatLibrary,
        this.accounts,
        this.mcpRegistry,
        caller.ownerId,
      ),
      this.settings.read('library_settings'),
    ]);

    const reviewed = await this.chatLibrary.reviewChatChange(context, {
      action: 'create',
      record: {
        name: fields.name,
        description: fields.description,
        body: {
          kind: 'deep_agent',
          content: DeepAgentContentSchema.parse(
            contentOf(fields, settings.value.defaultMaxTurns),
          ),
        },
      },
      system: false,
    });

    return { context, reviewed };
  }

  /** The agents the starter's chat starts by name (`chatListing`): the ones the trainer may offer. */
  private async launchable(ownerId: string) {
    const records = await this.chatLibrary.chatRecords(ownerId);
    // Keep each winner's own position even when an earlier record has the same name.
    const winners = new Set(nameWinners(records));
    return records.flatMap((record) =>
      winners.has(record) &&
      inRootLaunchSet(record) &&
      isStartableKind(record.kind)
        ? [{ ...record, kind: record.kind }]
        : [],
    );
  }

  private async launchableAgent(ownerId: string, agentId: string) {
    return (await this.launchable(ownerId)).find(
      (record) => record.id === agentId,
    );
  }
}
