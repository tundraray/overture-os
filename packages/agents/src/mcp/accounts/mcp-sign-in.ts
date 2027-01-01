import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_CONNECT_CONFIRMATION } from '@overture-os/contracts';
import { RuntimeTasksRepository } from '@overture-os/db';
import { QUESTION_TASK_TYPE, type Task } from '@overture-os/runtime';

import { ConfirmationResolutionSchema } from '../../session';
import {
  MidStepQuestions,
  type FollowedQuestion,
  type McpCallScope,
  type QuestionWatch,
} from '../questions/mid-step-questions';

import { connectCardOf, McpAccounts } from './mcp-accounts';

/**
 * How a request to sign in ended: `signed_in` — the owner has an account and the call may be sent again;
 * `declined` — he refused; `no_answer` — the time passed, or none was left for a card; `no_access` — he may not
 * connect the server, or may no longer use the call's tool; `aborted` — the call was cut off.
 */
export type SignInOutcome =
  'signed_in' | 'declined' | 'no_answer' | 'no_access' | 'aborted';

/** One try: an outcome, or `withdrawn` — the call that asked the joined card took it back unanswered. */
interface SignInTry {
  readonly outcome: SignInOutcome | 'withdrawn';
  /** The card the try waited on; `null` — it needed none. */
  readonly question: FollowedQuestion | null;
}

/**
 * The sign-in of a direct MCP call the server refused for want of an account: the call waits in the middle of its step
 * on an `agents.connect` card of the server, its own or one already open in the conversation, and learns whether
 * the owner signed in. The owner is always the call's; a card is only looked up among his own.
 */
@Injectable()
export class McpSignIn {
  /** The last look-up in line per conversation and server; an entry lives only while a look-up runs. */
  private readonly lines = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(MidStepQuestions)
    private readonly questions: Pick<MidStepQuestions, 'follow'>,
    @Inject(McpAccounts)
    private readonly accounts: Pick<
      McpAccounts,
      'credentialsFor' | 'connectCard' | 'usableTools'
    >,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: Pick<
      RuntimeTasksRepository,
      'listWaitingOfType'
    >,
  ) {}

  /**
   * Waits for the owner's sign-in to the call's server. A joined card withdrawn by the call that asked it is no
   * answer of the user: the request starts again, and the call's own limit ends the repeats. The rights are read
   * again after a sign-in: they were checked before the wait, and the tool, the server or the user may be off by now.
   */
  async request(scope: McpCallScope): Promise<SignInOutcome> {
    for (;;) {
      const startedAt = Date.now();
      const { outcome: tried, question } = await this.attempt(scope);

      const outcome =
        tried === 'signed_in' && !(await this.mayCall(scope))
          ? 'no_access'
          : tried;

      scope.logger.info('mcp sign-in request ended', {
        agentId: scope.agentId,
        callId: scope.callId,
        server: scope.server,
        tool: scope.tool,
        questionId: question?.questionId ?? null,
        ownCard: question?.own ?? null,
        outcome,
        waitedMs: Date.now() - startedAt,
      });

      if (outcome !== 'withdrawn') return outcome;
    }
  }

  /** The gate allows the owner the call's tool now, on a server that is still on. */
  private async mayCall({
    ownerId,
    server,
    tool,
  }: McpCallScope): Promise<boolean> {
    const usable = await this.accounts.usableTools(ownerId);
    return usable.some(
      (each) => each.server === server && each.tools.includes(tool),
    );
  }

  /** One card at most; the tree's signal is heard from before the look-up, so the card's end cannot be missed. */
  private attempt(scope: McpCallScope): Promise<SignInTry> {
    return this.questions.follow(scope, async (watch) => {
      const found = await this.inLine(scope, () =>
        this.cardOrEnd(scope, watch),
      );

      if (typeof found === 'string') return { outcome: found, question: null };

      const closed = await watch.end(found);
      return { outcome: outcomeOf(closed, found, scope), question: found };
    });
  }

  /**
   * The card to wait on, or the outcome that needs none. The open card is read before the account: a sign-in between
   * the two reads closes the card and is seen as the account, so the user is not asked again.
   */
  private async cardOrEnd(
    scope: McpCallScope,
    watch: QuestionWatch,
  ): Promise<FollowedQuestion | SignInOutcome> {
    const { ownerId, server, signal } = scope;
    if (signal.aborted) return 'aborted';

    const open = await this.openCard(scope);

    const credentials = await this.accounts.credentialsFor(
      server,
      ownerId,
      'call',
    );

    if (signal.aborted) return 'aborted';
    if (Date.now() >= scope.waitUntil) return 'no_answer';
    if (credentials.kind === 'server_gone') return 'no_access';
    // An account whose refresh failed in transport is still an account: the call sent again reports the failure.
    if (credentials.kind !== 'auth_required') return 'signed_in';
    if (open !== undefined) return open;

    const card = await this.accounts.connectCard(ownerId, server);
    if (signal.aborted) return 'aborted';
    if (card === undefined) return 'no_access';

    return watch.ask(AGENTS_CONNECT_CONFIRMATION, { content: card });
  }

  /** An open connection card of the server anywhere in the conversation, whoever asked it. */
  private async openCard({
    ownerId,
    rootId,
    server,
  }: McpCallScope): Promise<FollowedQuestion | undefined> {
    const open = await this.taskRows.listWaitingOfType(
      ownerId,
      QUESTION_TASK_TYPE,
    );

    const card = open.find(
      (question) =>
        question.rootId === rootId &&
        connectCardOf(question.input)?.server === server,
    );

    return card === undefined
      ? undefined
      : { questionId: card.taskId, own: false };
  }

  /** Runs the look-ups of one conversation and server one after another: the next one finds the card of the last. */
  private async inLine<T>(
    { rootId, server }: McpCallScope,
    work: () => Promise<T>,
  ): Promise<T> {
    const key = JSON.stringify([rootId, server]);
    // A look-up that failed is its own call's failure; the next in line goes on.
    const run = (this.lines.get(key) ?? Promise.resolve()).then(work, work);
    this.lines.set(key, run);

    try {
      return await run;
    } finally {
      if (this.lines.get(key) === run) this.lines.delete(key);
    }
  }
}

/** What the card the call waited on says once the wait is over. */
function outcomeOf(
  card: Pick<Task, 'status' | 'result'>,
  { own }: FollowedQuestion,
  { signal }: McpCallScope,
): SignInTry['outcome'] {
  if (signal.aborted) return 'aborted';
  if (card.status === 'completed') {
    return ConfirmationResolutionSchema.parse(card.result).approve
      ? 'signed_in'
      : 'declined';
  }

  // An own card is withdrawn only at the limit, and a joined one still open means the limit too.
  return own || card.status === 'waiting' ? 'no_answer' : 'withdrawn';
}
