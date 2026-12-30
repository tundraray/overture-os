import type {
  ElicitRequestFormParams,
  ElicitResult,
} from '@modelcontextprotocol/client';
import { Inject, Injectable } from '@nestjs/common';

import {
  AGENTS_ELICITATION_CONFIRMATION,
  formFields,
} from '@overture-os/contracts';

import { CANCEL, elicitationForm, elicitResultOf } from './elicitation-form';
import { MidStepQuestions, type McpCallScope } from './mid-step-questions';

/** The MCP call a server's request comes in; the request brings its own signal. */
type ElicitationScope = Omit<McpCallScope, 'signal'> & {
  /** The server's address from the registry. */
  readonly serverUrl: string;
};

/**
 * An MCP server's request for data during a call (chat-forms KD-4, Flow 2): the request becomes an
 * `agents.elicitation` card — a question asked in the middle of the step — and the call waits in the open until the
 * question closes, its limit passes or the call ends; the server gets `accept`, `decline` or `cancel`. Neither the
 * request nor the answer reaches the agent's history: the question does not wake the agent.
 */
@Injectable()
export class McpElicitations {
  constructor(
    @Inject(MidStepQuestions)
    private readonly questions: Pick<MidStepQuestions, 'follow'>,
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
      // The question's input, as `ElicitationQuestionSchema` of the operations reads it.
      const question = await this.questions.follow(
        { ...scope, signal },
        async (watch) =>
          watch.end(
            await watch.ask(AGENTS_ELICITATION_CONFIRMATION, {
              content: built.form,
              requestedSchema: params.requestedSchema,
              serverMessage: params.message,
              serverUrl: scope.serverUrl,
            }),
          ),
      );
      const result = elicitResultOf(question, params.requestedSchema);
      logger.info('mcp elicitation answered', {
        ...fields,
        questionId: question.taskId,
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
}
