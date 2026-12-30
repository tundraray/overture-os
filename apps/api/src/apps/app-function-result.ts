import type { AppFunctionRunAnswer } from '@overture-os/agents';
import type {
  AppFunctionFailedError,
  AppFunctionResult,
} from '@overture-os/contracts';

import { mcpAppRefused } from '../agents/mcp.errors';
import { httpErrorWith } from '../common/api-error';

/**
 * The HTTP answer of a function run: its value; 422 `APP_FUNCTION_FAILED` with the reason; 409 `MCP_APP_REFUSED`
 * naming the first refused call; `null` when the client is gone.
 */
export function appFunctionResult(
  answer: AppFunctionRunAnswer,
): AppFunctionResult | null {
  switch (answer.kind) {
    case 'value':
      return { value: answer.value };
    case 'failed':
      throw httpErrorWith('APP_FUNCTION_FAILED', {
        reason: answer.reason,
        text: answer.text,
        timeoutSeconds: answer.timeoutSeconds,
      } satisfies Pick<
        AppFunctionFailedError,
        'reason' | 'text' | 'timeoutSeconds'
      >);
    case 'refused':
      throw mcpAppRefused(answer.reason, answer.tool);
    case 'aborted':
      return null;
  }
}
