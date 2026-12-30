import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  type CliAnswer,
  CliPermissionSchema,
  CliPlanSchema,
  type CliRequest,
} from '@overture-os/contracts';
import { isFinished, type StepContext, type Task } from '@overture-os/runtime';
import { z } from 'zod';

import { agentOwner } from '../agent/agent-state';
import { askTellingParent } from '../agent/step/wait-notice';
import { ConfirmationResolutionSchema, isQuestion } from '../session/task-tree';
import type { ConfirmationRequest } from '../tools/tool-runner';
import type { RunningCli } from './attached-turn';
import type { CliAgent } from './cli-agent';
import type { OpenCliCalls } from './cli-entries';

/** What the question of a CLI's card keeps besides the fields every card has: the request it stands for. */
const RequestPayloadSchema = z.object({
  requestId: z.string(),
  callId: z.string(),
});

/** A request of the CLI with the question asked about it, whatever became of the question. */
interface AskedRequest extends z.infer<typeof RequestPayloadSchema> {
  readonly question: Task;
}

export async function askedRequests(
  agent: CliAgent,
  ctx: StepContext,
): Promise<AskedRequest[]> {
  const tree = await agent.tasks.listTree(ctx.rootId, agentOwner(ctx));
  return tree.flatMap((question) => {
    if (question.parentId !== ctx.taskId || !isQuestion(question)) return [];
    const { data } = z
      .object({ payload: RequestPayloadSchema })
      .safeParse(question.input);
    return data === undefined ? [] : [{ ...data.payload, question }];
  });
}

/** The questions of the CLI's open cards by the id of their request. */
export type OpenCards = ReadonlyMap<string, string>;

const openAmong = (asked: readonly AskedRequest[]): Map<string, string> =>
  new Map(
    asked
      .filter(({ question }) => !isFinished(question.status))
      .map(({ requestId, question }) => [requestId, question.taskId]),
  );

export async function openCards(
  agent: CliAgent,
  ctx: StepContext,
): Promise<OpenCards> {
  return openAmong(await askedRequests(agent, ctx));
}

/** A request the user himself answers. */
type CardRequest = Exclude<CliRequest, { kind: 'action' }>;

/** The card of a request. */
function cardOf(request: CardRequest): {
  readonly kind: string;
  readonly content: unknown;
} {
  switch (request.kind) {
    case 'permission':
      return {
        kind: AGENTS_CLI_PERMISSION_CONFIRMATION,
        content: CliPermissionSchema.parse(request),
      };
    case 'question':
      return { kind: AGENTS_QUESTION_CONFIRMATION, content: request.questions };
    case 'plan':
      return {
        kind: AGENTS_CLI_PLAN_CONFIRMATION,
        content: CliPlanSchema.parse(request),
      };
  }
}

/** Asks the user about a call of the CLI, on the CLI's computer; joins the caller's transaction. */
export function askOnComputer(
  agent: CliAgent,
  ctx: StepContext,
  cli: RunningCli,
  {
    requestId,
    kind,
    payload,
  }: {
    readonly requestId: string;
    readonly kind: string;
    readonly payload: Pick<
      ConfirmationRequest['payload'],
      'description' | 'callId' | 'tool' | 'server' | 'args' | 'content'
    >;
  },
): Promise<string> {
  const ownerId = agentOwner(ctx);
  return askTellingParent(agent, ctx, {
    kind,
    ask: () =>
      agent.questions.ask(
        {
          ...payload,
          agentId: ctx.taskId,
          ownerId,
          rootId: ctx.rootId,
          logger: ctx.logger,
        },
        kind,
        { ...payload, requestId, installationId: cli.installationId },
      ),
    enqueue: (message) => agent.inbox.enqueue({ ...message, ownerId }),
  });
}

/** What the CLI gets for the user's decision; a skipped question is a refusal. */
function answerOf(
  request: CardRequest,
  {
    approve,
    answers,
    comment,
    forSession,
  }: z.infer<typeof ConfirmationResolutionSchema>,
): CliAnswer['answer'] {
  if (!approve || (request.kind === 'question' && answers === undefined))
    return { kind: 'deny', ...(comment === undefined ? {} : { comment }) };
  if (answers !== undefined) return { kind: 'form', answers };
  return { kind: forSession === true ? 'allow_session' : 'allow' };
}

/**
 * The cards of a turn's requests while a step is attached to it. Every batch brings all the open requests, and the
 * cards follow them: a new request opens a card, a request that is gone withdraws its card, and one the user has decided
 * on gets the decision, which the history holds first. A card outlives the step: the next one finds it by its request.
 * Only the card of a plugin's action is opened and read by `ActionCalls`.
 */
export class RequestCards {
  /** The requests this step has given their answers. */
  private readonly answered = new Set<string>();

  constructor(
    private readonly agent: CliAgent,
    private readonly ctx: StepContext,
    private readonly cli: RunningCli,
    private readonly description: string,
    private opened: OpenCards,
  ) {}

  /** A card waits for the user. */
  get waiting(): boolean {
    return this.opened.size > 0;
  }

  get open(): OpenCards {
    return this.opened;
  }

  /** Brings the cards in line with the open requests; `false` — the step is no longer current. */
  async settle(
    requests: readonly CliRequest[],
    calls: OpenCliCalls,
  ): Promise<boolean> {
    if (requests.length === 0 && !this.waiting) return true;
    const own = requests.filter((request) => request.kind !== 'action');
    const asked = await askedRequests(this.agent, this.ctx);
    const known = new Map(asked.map((each) => [each.requestId, each]));
    const requested = new Set(requests.map(({ requestId }) => requestId));
    const open = openAmong(asked);
    const withdrawn = [...open].filter(([id]) => !requested.has(id));
    // A long batch may bring a request ahead of its call: the next one brings both.
    const fresh = own.filter(
      ({ requestId, callId }) => !known.has(requestId) && calls.has(callId),
    );
    if (withdrawn.length + fresh.length > 0) {
      const opened = await this.ctx.guard(async () => {
        await this.stop(withdrawn.map(([, questionId]) => questionId));
        const added: [string, string][] = [];
        for (const request of fresh)
          added.push([request.requestId, await this.ask(request, calls)]);
        return added;
      });
      if (opened.outcome === 'fenced') return false;
      for (const [id] of withdrawn) open.delete(id);
      for (const [id, questionId] of opened.value) open.set(id, questionId);
    }
    this.opened = open;
    for (const request of own) {
      const card = known.get(request.requestId);
      if (card?.question.status !== 'completed') continue;
      if (!(await this.answer(request, card.question))) return false;
    }
    return true;
  }

  /** Withdraws every open card in the caller's transaction: the turn they stood in is over. */
  async withdraw(): Promise<void> {
    await this.stop([...(await openCards(this.agent, this.ctx)).values()]);
  }

  private async stop(questionIds: readonly string[]): Promise<void> {
    for (const questionId of questionIds)
      await this.agent.control.stop(questionId, agentOwner(this.ctx));
  }

  private ask(request: CardRequest, calls: OpenCliCalls): Promise<string> {
    const call = calls.get(request.callId)?.call;
    if (call === undefined)
      throw new Error(`Request ${request.requestId} is about no open call`);
    const { kind, content } = cardOf(request);
    return askOnComputer(this.agent, this.ctx, this.cli, {
      requestId: request.requestId,
      kind,
      payload: { ...call, description: this.description, content },
    });
  }

  /** The decision goes into the history, then to the CLI. */
  private async answer(request: CardRequest, question: Task): Promise<boolean> {
    const { agent, ctx, cli } = this;
    const { requestId, callId } = request;
    if (this.answered.has(requestId)) return true;
    const resolution = ConfirmationResolutionSchema.parse(question.result);
    const answer = answerOf(request, resolution);
    const recorded = await ctx.guard(() =>
      agent.callRecords.recordDecision(
        { taskId: ctx.taskId, callId },
        {
          approved: answer.kind !== 'deny',
          ...(answer.kind === 'allow_session' ? { forSession: true } : {}),
        },
      ),
    );
    if (recorded.outcome === 'fenced') return false;
    const given = await agent.turns.answer(
      { ownerId: agentOwner(ctx), installationId: cli.installationId },
      { turnId: cli.turn.id, requestId, answer },
      ctx.signal,
    );
    if (given !== 'undelivered') this.answered.add(requestId);
    return true;
  }
}
