import type { Logger } from '@overture-os/common';
import { CliActionsSchema, type CliActions } from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

const ANSWER_MS = 5000;

/**
 * Reads the plugins' actions the CLI of a conversation may call. Without an answer of the server the last set it gave
 * stays.
 */
export function createActionReader(
  conversationId: string,
  send: AskServer,
  logger: Logger,
) {
  let actions: CliActions['actions'] = [];

  return async (signal: AbortSignal): Promise<CliActions['actions']> => {
    try {
      const response = await send(
        `/api/desktop/conversations/${conversationId}/actions`,
        {
          method: 'GET',
          signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
        },
      );

      if (!response.ok) {
        throw new Error(`The server answered ${response.status}`);
      }

      ({ actions } = CliActionsSchema.parse(await response.json()));
    } catch (error) {
      logger.info('cli actions not read, the last ones stay', {
        error,
        actions: actions.length,
      });
    }

    return actions;
  };
}
