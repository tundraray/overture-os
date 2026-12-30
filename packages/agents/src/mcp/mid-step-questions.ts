import type { Logger } from '@overture-os/common';
import {
  type RuntimeTreeSignal,
  RuntimeTreeSignalSchema,
} from '@overture-os/contracts';
import { RuntimeTasksRepository } from '@overture-os/db';
import {
  Dispatcher,
  isFinished,
  type Task,
  TaskControl,
} from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { ConversationNews } from '../session/conversation-news';
import { signalConversation } from '../session/conversation-signal';

/** The call a card asks the user about in the middle of a step, as every card of it names it. */
export interface AskedCall {
  readonly agentId: string;
  readonly ownerId: string;
  /** The conversation: the root of the agent's tree. */
  readonly rootId: string;
  /** The session's description, as on every card of the agent. */
  readonly description: string;
  readonly callId: string;
  /** `null` — the call is of no MCP server. */
  readonly server: string | null;
  readonly tool: string;
  readonly args: unknown;
  readonly logger: Logger;
}

/** The direct MCP call that needs the user in the middle of its step, and until when it may wait for him. */
export interface McpCallScope extends AskedCall {
  readonly server: string;
  /** Ends the wait at once: the step or the call was cut off. */
  readonly signal: AbortSignal;
  /** Epoch ms: the wait ends here, before the step's limit. */
  readonly waitUntil: number;
  /** Frees the step's slot of the runtime while the call waits for the user (`StepContext.yieldSlot`). */
  readonly yieldSlot: () => void;
}

/** A question the call waits for. */
export interface FollowedQuestion {
  readonly questionId: string;
  /** This call asked it, so this call withdraws it; a question of another call is only watched. */
  readonly own: boolean;
}

/** What a call does with questions while it hears the tree's signal. */
export interface QuestionWatch {
  /** Asks the user about the call; `payload` adds the card's own fields to those every card of a call has. */
  readonly ask: (
    kind: string,
    payload: { readonly content: unknown } & Readonly<Record<string, unknown>>,
  ) => Promise<FollowedQuestion>;
  /**
   * Waits until the question closes, the call's limit passes or its signal aborts, and returns the question as it is
   * then. An own question still open is withdrawn first, so its card leaves the stack; an answer that came just
   * before is still the one returned.
   */
  readonly end: (question: FollowedQuestion) => Promise<Task>;
}

/**
 * Questions to the user in the middle of a step. Such a question does not wake the agent and leaves nothing in its
 * history. One of an MCP call lives as long as the call waits for it, with the step's slot free (`follow`); one of a
 * CLI outlives the step and is closed by whoever leads the CLI's turn.
 */
@Injectable()
export class MidStepQuestions {
  constructor(
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'ask' | 'get' | 'stop'>,
    @Inject(Dispatcher)
    private readonly dispatcher: Pick<Dispatcher, 'subscribeTree'>,
    /** The sender of the attention event that tells an absent user about the card. */
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    @Inject(ConversationNews)
    private readonly news: Pick<ConversationNews, 'needsDecision'>,
  ) {}

  /**
   * Runs `work` subscribed to the runtime's tree signal, so the end of any question `work` asks or finds cannot
   * pass unseen. Without the signal (`RUNTIME_NOTIFY` off, the listener lost) a wait ends at its limit, and an
   * answer given meanwhile is still the one returned.
   */
  async follow<T>(
    scope: McpCallScope,
    work: (watch: QuestionWatch) => Promise<T>,
  ): Promise<T> {
    const { ownerId, rootId, signal } = scope;
    const finished = new Set<string>();
    let wake = () => {};
    const unsubscribe = this.hear(rootId, (notice) => {
      if (notice.status === undefined || !isFinished(notice.status)) return;
      finished.add(notice.taskId);
      wake();
    });
    try {
      return await work({
        ask: async (kind, payload) => ({
          questionId: await this.ask(scope, kind, payload),
          own: true,
        }),
        end: async ({ questionId, own }) => {
          scope.yieldSlot();
          await new Promise<void>((resolve) => {
            const timer = setTimeout(done, scope.waitUntil - Date.now());
            function done() {
              clearTimeout(timer);
              signal.removeEventListener('abort', done);
              resolve();
            }
            signal.addEventListener('abort', done, { once: true });
            wake = () => {
              if (finished.has(questionId)) done();
            };
            if (signal.aborted) done();
            wake();
          });
          if (own && !finished.has(questionId))
            await this.tasks.stop(questionId, ownerId);
          return this.tasks.get(questionId, ownerId);
        },
      });
    } finally {
      unsubscribe();
    }
  }

  /** Hears every change in the tree of the conversation until the returned function is called. */
  hear(
    rootId: string,
    listener: (notice: RuntimeTreeSignal) => void,
  ): () => void {
    return this.dispatcher.subscribeTree((payload) => {
      const notice = RuntimeTreeSignalSchema.parse(JSON.parse(payload));
      if (notice.rootId === rootId) listener(notice);
    });
  }

  /**
   * Writes the question, then tells the owner's streams, and the assistant that follows the conversation, that it waits
   * for his decision; all of it joins the caller's transaction, if he has one. Returns the question's id.
   */
  async ask(
    call: AskedCall,
    kind: string,
    payload: Readonly<Record<string, unknown>>,
  ): Promise<string> {
    const { agentId, ownerId, rootId, description, callId } = call;
    const { tool, server, args } = call;
    const questionId = await this.tasks.ask(agentId, ownerId, {
      kind,
      payload: {
        agentId,
        description,
        callId,
        tool,
        server,
        args,
        ...payload,
      },
    });
    await signalConversation(this.signals, {
      ownerId,
      event: {
        type: 'attention',
        data: { threadId: rootId, event: 'decision' },
      },
    });
    await this.news.needsDecision({ rootId, ownerId });
    call.logger.info('attention event sent for a question asked in the step', {
      agentId,
      callId,
      questionId,
      event: 'decision',
    });
    return questionId;
  }
}
