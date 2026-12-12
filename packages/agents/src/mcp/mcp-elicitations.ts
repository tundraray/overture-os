import type {
  ElicitRequestFormParams,
  ElicitResult,
} from '@modelcontextprotocol/client';
import type { Logger } from '@overture-os/common';
import {
  AGENTS_ELICITATION_CONFIRMATION,
  formFields,
  type Form,
  RuntimeTreeSignalSchema,
} from '@overture-os/contracts';
import { Dispatcher, isFinished, TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { CANCEL, elicitationForm, elicitResultOf } from './elicitation-form';

/** The MCP call a server's request comes in, and until when it may wait for the user. */
interface ElicitationScope {
  readonly agentId: string;
  readonly ownerId: string;
  /** The session's description, as on every card of the agent. */
  readonly description: string;
  readonly callId: string;
  readonly server: string;
  /** The server's address from the registry. */
  readonly serverUrl: string;
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** Epoch ms: the wait ends here with `cancel`, before the step's limit (KD-4). */
  readonly waitUntil: number;
  /** Frees the step's slot of the runtime while the call waits for the user (`StepContext.yieldSlot`). */
  readonly yieldSlot: () => void;
  readonly logger: Logger;
}

/**
 * An MCP server's request for data during a call (chat-forms KD-4, Flow 2): the request becomes an
 * `agents.elicitation` card — a question asked in the middle of the step — and the call waits in the open until the
 * question closes, its limit passes or the call ends; the server gets `accept`, `decline` or `cancel`. Neither the
 * request nor the answer reaches the agent's history: the question does not wake the agent.
 */
@Injectable()
export class McpElicitations {
  constructor(
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'ask' | 'get' | 'stop'>,
    @Inject(Dispatcher)
    private readonly dispatcher: Pick<Dispatcher, 'subscribeTree'>,
  ) {}

  async answer(
    scope: ElicitationScope,
    params: ElicitRequestFormParams,
    signal: AbortSignal,
  ): Promise<ElicitResult> {
    const { logger } = scope;
    const fields = {
      agentId: scope.agentId,
      callId: scope.callId,
      server: scope.server,
      tool: scope.tool,
    };
    const built = elicitationForm(params.requestedSchema, scope.tool);
    const waitMs = scope.waitUntil - Date.now();
    if (built.kind === 'refused' || waitMs <= 0) {
      const refusal =
        built.kind === 'refused'
          ? { reason: built.reason, detail: built.detail }
          : { reason: 'no_time_left', detail: null };
      logger.info('mcp elicitation refused', {
        ...fields,
        outcome: 'refused',
        ...refusal,
      });
      return CANCEL;
    }
    logger.info('mcp elicitation received', {
      ...fields,
      fieldCount: formFields(built.form).length,
      waitMs,
    });
    const startedAt = Date.now();
    scope.yieldSlot();
    try {
      const { questionId, result } = await this.waitForAnswer(
        scope,
        { params, form: built.form },
        { signal, waitMs },
      );
      logger.info('mcp elicitation answered', {
        ...fields,
        questionId,
        outcome: result.action,
        waitedMs: Date.now() - startedAt,
      });
      return result;
    } catch (error) {
      logger.error('mcp elicitation failed', {
        ...fields,
        waitedMs: Date.now() - startedAt,
        error,
      });
      throw error;
    }
  }

  /**
   * Subscribes to the runtime's tree signal of the process's one listener first, so the question's end cannot pass
   * unseen, then asks the question and waits for its end, the limit or the call's end. A question still open then
   * is stopped: the card leaves the stack, and the end read after it decides what the server gets. Without the
   * signal (`RUNTIME_NOTIFY` off, the listener lost) the wait ends at its limit, and an answer given meanwhile is
   * still the one the server gets.
   */
  private async waitForAnswer(
    scope: ElicitationScope,
    request: { readonly params: ElicitRequestFormParams; readonly form: Form },
    wait: { readonly signal: AbortSignal; readonly waitMs: number },
  ): Promise<{ readonly questionId: string; readonly result: ElicitResult }> {
    const finished = new Set<string>();
    let wake = () => {};
    const unsubscribe = this.dispatcher.subscribeTree((payload) => {
      const notice = RuntimeTreeSignalSchema.parse(JSON.parse(payload));
      if (notice.status === undefined || !isFinished(notice.status)) return;
      finished.add(notice.taskId);
      wake();
    });
    try {
      const questionId = await this.tasks.ask(scope.agentId, scope.ownerId, {
        kind: AGENTS_ELICITATION_CONFIRMATION,
        payload: questionPayload(scope, request),
      });
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, wait.waitMs);
        function done() {
          clearTimeout(timer);
          wait.signal.removeEventListener('abort', done);
          resolve();
        }
        wait.signal.addEventListener('abort', done, { once: true });
        wake = () => {
          if (finished.has(questionId)) done();
        };
        if (wait.signal.aborted) done();
        wake();
      });
      if (!finished.has(questionId))
        await this.tasks.stop(questionId, scope.ownerId);
      const question = await this.tasks.get(questionId, scope.ownerId);
      return {
        questionId,
        result: elicitResultOf(question, request.params.requestedSchema),
      };
    } finally {
      unsubscribe();
    }
  }
}

/**
 * The question's input (Data Model), as `ElicitationQuestionSchema` of the operations reads it: the request with its
 * form, the server's schema, message and address.
 */
function questionPayload(
  scope: ElicitationScope,
  request: { readonly params: ElicitRequestFormParams; readonly form: Form },
): Record<string, unknown> {
  return {
    agentId: scope.agentId,
    description: scope.description,
    callId: scope.callId,
    tool: scope.tool,
    server: scope.server,
    args: scope.args,
    content: request.form,
    requestedSchema: request.params.requestedSchema,
    serverMessage: request.params.message,
    serverUrl: scope.serverUrl,
  };
}
