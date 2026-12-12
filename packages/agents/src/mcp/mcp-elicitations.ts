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
import {
  DATABASE_CONNECTION,
  type DatabaseConnection,
  listenChannel,
} from '@overture-os/db';
import {
  isFinished,
  RUNTIME_TREE_CHANNEL,
  TaskControl,
} from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { elicitationForm, elicitResultOf } from './elicitation-form';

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
  readonly logger: Logger;
}

const CANCEL: ElicitResult = { action: 'cancel' };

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
    @Inject(DATABASE_CONNECTION)
    private readonly connection: Pick<DatabaseConnection, 'pool'>,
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
   * Listens to the runtime's tree signal first, so the question's end cannot pass unseen, then asks the question
   * and waits for its end, the limit, the call's end or a lost signal. A question still open then is stopped: the
   * card leaves the stack, and the end read after it decides what the server gets.
   */
  private async waitForAnswer(
    scope: ElicitationScope,
    request: { readonly params: ElicitRequestFormParams; readonly form: Form },
    wait: { readonly signal: AbortSignal; readonly waitMs: number },
  ): Promise<{ readonly questionId: string; readonly result: ElicitResult }> {
    const finished = new Set<string>();
    let wake = () => {};
    let lost = false;
    const release = await listenChannel(
      this.connection.pool,
      RUNTIME_TREE_CHANNEL,
      {
        onPayload: (payload) => {
          const notice = RuntimeTreeSignalSchema.parse(JSON.parse(payload));
          if (notice.status === undefined || !isFinished(notice.status)) return;
          finished.add(notice.taskId);
          wake();
        },
        onLost: (error) => {
          scope.logger.warn('mcp elicitation lost the tree signal', {
            callId: scope.callId,
            error,
          });
          lost = true;
          wake();
        },
      },
    );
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
          if (lost || finished.has(questionId)) done();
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
      release();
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
