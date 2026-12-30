import type { CallFailure, FailureCause } from './call-outcome';
import type { AppsTranslator } from '../../translators';

const CAUSE_KEY = {
  function_not_found: 'functionNotFound',
  function_failed: 'functionFailed',
  crashed: 'functionFailed',
  tool_failed: 'other',
  server_down: 'serverDown',
  server_account: 'serverAccount',
  invalid_call: 'invalidCall',
  record_gone: 'recordGone',
  network: 'network',
  other: 'other',
} as const satisfies Record<FailureCause, string>;

/** The reason of a failed call in words: the tool's or the function's own text, or the catalogue's. */
export function failureReason(t: AppsTranslator, failure: CallFailure): string {
  switch (failure.kind) {
    case 'refused':
      return failure.reason === 'no_access'
        ? t('block.noAccess', { tool: failure.tool })
        : t('block.readOnly');
    case 'plugin_action':
      return failure.text;
    case 'limit':
      return failure.reason === 'timeout'
        ? t('block.timeout', { seconds: failure.timeoutSeconds })
        : t('block.memory');
    case 'error':
      return 'text' in failure.reason
        ? failure.reason.text
        : t(`block.cause.${CAUSE_KEY[failure.reason.cause]}`);
  }
}
