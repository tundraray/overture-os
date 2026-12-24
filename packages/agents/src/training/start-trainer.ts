import type { Logger } from '@overture-os/common';
import {
  choosesTrainer,
  type FileSummary,
  START_TRAINER_TOOL,
  TEST_RUN_DESCRIPTION_MAX,
  TRAINER_BUILTIN_KEY,
} from '@overture-os/contracts';
import {
  ConversationTasksRepository,
  MessagesRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { AccessAudit, AccessGate } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  RECORD_LIBRARY,
} from '../agents.tokens';
import type { AgentsConfig } from '../config';
import { FILE_NOT_FOUND } from '../files/agent-files';
import { ConversationFiles } from '../files/conversation-files';
import { AgentsProviders } from '../model/providers/provider-registry';
import { History, type UserMessageEntry } from '../session/history';
import { Sessions } from '../session/sessions';
import type { RecordLibrary } from '../start/record-library';
import {
  auditStartRefusal,
  resolveStart,
  type StartResolution,
} from '../start/resolve-start';
import { CHILD_FILES_ARG, WAITING_RULE } from '../tools/agents/start-agent';
import { startChild, startLogFields } from '../tools/agents/start-child';
import type { AgentTool, InCommitAgentTool } from '../tools/tool';
import { TEST_RUN_POOL_TASKS } from './pool';
import { testRunRunningText } from './trainer-revival';
import { selfLearningSettings } from './training-reads';

/** The root's last message asks for the trainer, and none was started since it. */
export async function awaitsTrainer(
  messageRows: Pick<MessagesRepository, 'succeededSinceLastMessage'>,
  rootId: string,
  last: UserMessageEntry,
): Promise<boolean> {
  return (
    choosesTrainer(last.content.tools) &&
    !(await messageRows.succeededSinceLastMessage(rootId, START_TRAINER_TOOL))
  );
}

const StartTrainerArgsSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1)
    .max(TEST_RUN_DESCRIPTION_MAX)
    .describe(
      "The agent the user needs, self-contained and in the user's language: the trainer does not see this conversation. Say what the agent does, with which systems, and give every example task of the user",
    ),
  files: CHILD_FILES_ARG,
});
type StartTrainerArgs = z.infer<typeof StartTrainerArgsSchema>;

const DESCRIPTION = [
  'Start the trainer: it creates a new agent with the user, tests it and fixes it. Only when the platform tells you the user chose it for their message; any other call is refused.',
  'The trainer asks the user its questions itself, on cards in this conversation; its report arrives as a message when it finishes.',
  'If the report says the user took an existing agent, start that agent at once, by the name and with the tool the report gives, on the original request of the user in this conversation.',
].join('\n');

/** What `prepare` hands `execute`. */
interface PreparedTrainerStart {
  readonly resolution: StartResolution;
  /** The summaries of the call's `files`; `undefined` when the caller does not see one of them. */
  readonly files: FileSummary[] | undefined;
  readonly capUsd: number;
  readonly startedAt: number;
}

/**
 * `start_trainer`, the chat's own tool (`ChatAgent.kindOwnTools`): starts the trainer of a test run as a sub-agent of
 * the chat, with its pool and its `trainings` row in the same commit. It runs only for a message that asks for the
 * trainer, once, and only while the user has no unfinished test run.
 */
@Injectable()
export class StartTrainer {
  readonly tools: readonly AgentTool[];

  constructor(
    @Inject(History) history: Pick<History, 'lastMessage'>,
    @Inject(MessagesRepository)
    messageRows: Pick<MessagesRepository, 'succeededSinceLastMessage'>,
    @Inject(Sessions) sessions: Sessions,
    @Inject(ConversationTasksRepository)
    sessionTaskRows: Pick<ConversationTasksRepository, 'write'>,
    @Inject(TrainingsRepository)
    trainingRows: Pick<TrainingsRepository, 'insert' | 'runningTestRun'>,
    @Inject(SettingsRepository) settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(ConversationFiles) files: Pick<ConversationFiles, 'givenBy'>,
    @Inject(RECORD_LIBRARY) library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(AgentsProviders) providers: AgentsProviders,
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    @Inject(AGENTS_CONFIG) { maxDepth }: Pick<AgentsConfig, 'maxDepth'>,
    @Inject(AGENTS_LOGGER) agentsLogger: Logger,
  ) {
    const logger = agentsLogger.child({ service: 'agents.start_trainer' });
    const tool: InCommitAgentTool<StartTrainerArgs, PreparedTrainerStart> = {
      name: START_TRAINER_TOOL,
      description: DESCRIPTION,
      argsSchema: StartTrainerArgsSchema,
      mode: 'in_commit',
      loggedArgs: ({ description, files: fileIds }) => ({
        descriptionChars:
          typeof description === 'string' ? description.length : null,
        files: fileIds ?? [],
      }),
      async prepare({ args, caller }) {
        const startedAt = Date.now();
        const resolution = await resolveStart(
          {
            ownerId: caller.ownerId,
            source: { kind: 'builtin', builtinKey: TRAINER_BUILTIN_KEY },
            callerModel: caller.run.model,
          },
          { library, access, providers },
        );
        const { trainingCapUsd } = await selfLearningSettings(settingsRows);
        return {
          resolution,
          files: await files.givenBy(caller.agentId, args.files ?? []),
          capUsd: trainingCapUsd,
          startedAt,
        };
      },
      async execute({ callId, args, caller, effects, prepared }) {
        if (prepared === undefined)
          throw new Error(
            `${START_TRAINER_TOOL} of agent ${caller.agentId} runs without its prepare`,
          );
        const { resolution, capUsd } = prepared;
        const entry = {
          ownerId: caller.ownerId,
          rootId: caller.rootId,
          parentId: caller.agentId,
          source: 'builtin' as const,
          resolution,
          startedAt: prepared.startedAt,
        };
        const logRefusal = (refusal: string) =>
          logger.info(
            'agents start refused',
            startLogFields({ ...entry, agentId: null, refusal }),
          );
        const last = await history.lastMessage(caller.agentId);
        if (
          last === undefined ||
          !(await awaitsTrainer(messageRows, caller.agentId, last))
        ) {
          logRefusal('not_awaited');
          return {
            kind: 'refused',
            reason: 'not_allowed',
            text: 'The user did not choose the trainer for this message, or it was already started for it.',
          };
        }
        const running = await trainingRows.runningTestRun(caller.ownerId);
        if (running !== undefined) {
          logRefusal('test_run_running');
          return {
            kind: 'refused',
            reason: 'not_allowed',
            text: testRunRunningText(running.title),
          };
        }
        if (prepared.files === undefined) {
          logRefusal('file_not_found');
          return { kind: 'done', outcome: 'tool_error', text: FILE_NOT_FOUND };
        }
        if (resolution.kind === 'refused') {
          await auditStartRefusal(audit, resolution);
          logRefusal(resolution.reason);
          return {
            kind: 'refused',
            reason: resolution.reason,
            refusalDetail:
              resolution.model === null ? null : { model: resolution.model },
          };
        }
        const testRunId = await startChild(
          { sessions, maxDepth },
          { effects, caller, callId },
          {
            run: resolution.run,
            prompt: args.description,
            // The built-in agent's own name, which the web shows in the user's language.
            description: resolution.run.name,
            files: prepared.files,
            testRun: true,
          },
        );
        await sessionTaskRows.write(testRunId, {
          written: TEST_RUN_POOL_TASKS,
          deleted: [],
          lastNumber: TEST_RUN_POOL_TASKS.length,
        });
        await trainingRows.insert({
          id: testRunId,
          description: args.description,
          capUsd,
        });
        await audit({
          kind: 'training_start',
          actor: caller.ownerId,
          objectType: 'conversation',
          objectId: caller.rootId,
          after: { trainingId: testRunId },
          outcome: 'ok',
        });
        logger.info('agents start done', {
          ...startLogFields({ ...entry, agentId: testRunId, refusal: null }),
          capUsd,
        });
        return {
          kind: 'done',
          outcome: 'success',
          text: `The trainer started in the background, run id ${testRunId}. It talks with the user on its own cards. ${WAITING_RULE}`,
          childAgentId: testRunId,
        };
      },
    };
    this.tools = [tool];
  }
}
