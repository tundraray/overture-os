import type { Logger } from '@overture-os/common';
import { MEMORY_REVIEW_TASK_TYPE } from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  type FinishedWindow,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import {
  type AccessAudit,
  type AccessGate,
  OwnerDisabledError,
} from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  MASK_SECRETS,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { envelope, MODEL_AUTHOR } from '../model/provider-messages';
import { AgentsProviders } from '../model/providers/provider-registry';
import { History } from '../session/history';
import { Sessions } from '../session/sessions';
import type { RecordLibrary } from '../start/record-library';
import {
  auditStartRefusal,
  resolveStart,
  type StartRefusal,
} from '../start/resolve-start';
import { startLogFields } from '../tools/agents/start-child';
import { cutText } from '../tools/results/large-result';
import { ToolRegistry } from '../tools/tool-registry';
import { answerOf, firstPhrase, pastRun } from '../training/past-run';
import { pastTaskIds } from '../training/training-reads';
import { type AgentCreationDeps, createAgent } from './operation-support';

/** At most this many runs, the newest, go into one review (daily-learning KD-6). */
const REVIEW_RUNS_MAX = 20;

/** The most characters of a run's answer or error in the review's task. */
const ANSWER_MAX = 300;

/** What the start of one pair's review takes (daily-learning KD-4): the pair, the window and who started it. */
export interface ReviewStartRequest {
  readonly agentId: string;
  readonly ownerId: string;
  /** The runs that ended after the previous review and not later than this one's start (`through`). */
  readonly window: FinishedWindow;
  /** The administrator's button started the review, not midnight. */
  readonly manual: boolean;
}

/**
 * Why a pair gets no review: the start's refusals and a disabled employee. A spent quota is not one: the review is
 * the platform's spend.
 */
type ReviewRefusalReason = StartRefusal['reason'] | 'owner_disabled';

/** How the start of a pair's review ends. */
export type ReviewStart =
  | {
      readonly kind: 'started';
      readonly reviewId: string;
      readonly runs: number;
    }
  | { readonly kind: 'no_runs' }
  | {
      readonly kind: 'refused';
      readonly reason: ReviewRefusalReason;
      readonly model: string | null;
    };

/** The start of a nightly review of one pair: the only way a `memory_review` task is created (daily-learning KD-4). */
@Injectable()
export class ReviewOperations {
  private readonly logger: Logger;
  private readonly creation: AgentCreationDeps;

  constructor(
    @Inject(Db) db: Db,
    @Inject(TaskControl) private readonly tasks: TaskControl,
    @Inject(Sessions) sessions: Sessions,
    @Inject(ConversationsRepository)
    private readonly conversationRows: ConversationsRepository,
    @Inject(History) private readonly history: History,
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) private readonly access: AccessGate,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(ToolRegistry)
    private readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>,
    @Inject(AgentsProviders)
    private readonly providers: Pick<AgentsProviders, 'connection'>,
    @Inject(MASK_SECRETS)
    private readonly maskSecrets: (text: string) => string,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.review' });
    this.creation = { db, tasks, sessions };
  }

  /**
   * In the caller's transaction (daily-learning KD-3): the employee's runs of the agent in the window by the
   * trainer's rule of past tasks, the newest `REVIEW_RUNS_MAX` — none, no review; the start on the employee's behalf
   * on the agent's active version — its model, else the newest run's — with his rights to the version and the model
   * — a refusal of the access gate writes its `access_denied` record; then the `memory_review` root, owned by the employee, and its
   * session with an empty title and the list of runs as its `task` entry.
   */
  async start(request: ReviewStartRequest): Promise<ReviewStart> {
    const { agentId, ownerId, window, manual } = request;
    const startedAt = Date.now();
    const result = await this.reviewStart(request);
    this.logger.info('agents.review.start answered', {
      agentId,
      ownerId,
      manual,
      after: window.after,
      through: window.through,
      outcome: 'ok',
      ...result,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  private async reviewStart({
    agentId,
    ownerId,
    window,
    manual,
  }: ReviewStartRequest): Promise<ReviewStart> {
    const runs = (
      await pastTaskIds(
        {
          conversationRows: this.conversationRows,
          access: this.access,
          registry: this.registry,
        },
        ownerId,
        agentId,
        { ownerId, finished: window },
      )
    ).slice(0, REVIEW_RUNS_MAX);
    const [newest] = runs;
    if (newest === undefined) return { kind: 'no_runs' };

    const newestRow = await this.conversationRows.find(newest);
    if (newestRow === undefined)
      throw new Error(`Past task ${newest} has no conversation`);
    const startedAt = Date.now();
    const resolution = await this.resolved(ownerId, agentId, newestRow.model);
    const entry = {
      ownerId,
      parentId: null,
      source: 'record' as const,
      recordId: agentId,
      startedAt,
    };
    if (resolution.kind === 'refused') {
      const refusal =
        resolution.reason === 'owner_disabled' ? null : resolution;
      if (refusal !== null) await auditStartRefusal(this.audit, refusal);
      this.logger.info(
        'agents start refused',
        startLogFields({
          ...entry,
          rootId: null,
          agentId: null,
          resolution: refusal,
          refusal: resolution.reason,
        }),
      );
      return {
        kind: 'refused',
        reason: resolution.reason,
        model: resolution.model,
      };
    }

    const { run } = resolution;
    const record = await this.library.resolve(ownerId, agentId);
    const description = record?.description ?? '';
    const created = await createAgent(this.creation, {
      task: { type: MEMORY_REVIEW_TASK_TYPE, ownerId },
      input: {
        memoryReview: {
          runs,
          manual,
          startedAt: window.through.toISOString(),
        },
      },
      start: {
        run,
        prompt: await this.taskText(run.name, description, runs),
        description: `Review of runs of "${run.name}"`,
      },
    });
    this.logger.info(
      'agents start done',
      startLogFields({
        ...entry,
        rootId: created.agentId,
        agentId: created.agentId,
        resolution,
        refusal: null,
      }),
    );
    return {
      kind: 'started',
      reviewId: created.agentId,
      runs: runs.length,
    };
  }

  /** The start of the agent on the employee's behalf. */
  private async resolved(ownerId: string, agentId: string, runModel: string) {
    try {
      const resolution = await resolveStart(
        {
          ownerId,
          source: { kind: 'record', recordId: agentId, expected: 'deep_agent' },
          callerModel: runModel,
        },
        {
          library: this.library,
          access: this.access,
          providers: this.providers,
        },
      );
      return resolution;
    } catch (error) {
      // A disabled employee is a refusal of his pair, not a failure of the review.
      if (!(error instanceof OwnerDisabledError)) throw error;
      return {
        kind: 'refused' as const,
        reason: 'owner_disabled' as const,
        model: null,
      };
    }
  }

  /**
   * The review's `task` entry (daily-learning DD, «Промпт разбора»): the agent's name and description, then the
   * runs newest first — id, end time, the first phrase of the task, the answer or the error — masked.
   */
  private async taskText(
    name: string,
    description: string,
    runs: readonly string[],
  ): Promise<string> {
    const lines = await Promise.all(
      runs.map(async (id) => {
        const { task } = await pastRun(
          { conversationRows: this.conversationRows, tasks: this.tasks },
          id,
        );
        const answer = answerOf(task);
        return [
          `- Run ${id}, finished ${task.finishedAt?.toISOString() ?? 'unknown'}`,
          `  Task: ${firstPhrase(await this.history.taskText(id))}`,
          `  ${task.status === 'completed' ? 'Answer' : 'Error'}: ${cutText(answer ?? '', ANSWER_MAX)}`,
        ].join('\n');
      }),
    );
    // Run text is what employees and models wrote: it reaches the model only inside the data envelope.
    const data = this.maskSecrets(
      [`Agent: ${name}`, `Description: ${description}`, '', ...lines].join(
        '\n',
      ),
    );
    return [
      'Review these runs of yours, newest first.',
      envelope('runs to review', MODEL_AUTHOR, data),
    ].join('\n');
  }
}
