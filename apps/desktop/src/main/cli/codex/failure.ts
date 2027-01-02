import type { CliFailure, CliFailureReason } from '@overture-os/contracts';

import type { RateLimits, TurnError } from './protocol';

const REASONS: Partial<Record<string, CliFailureReason>> = {
  unauthorized: 'cli_sign_in',
  usageLimitExceeded: 'cli_limit',
  rateLimitExceeded: 'cli_limit',
  serverOverloaded: 'cli_overloaded',
  apiKeySpendLimitExceeded: 'cli_billing',
  projectSpendLimitExceeded: 'cli_billing',
  organizationSpendLimitExceeded: 'cli_billing',
  gatewaySpendLimitExceeded: 'cli_billing',
};

/** What an error of the connection means by the code of the provider's answer. */
const STATUS_REASONS: Partial<Record<number, CliFailureReason>> = {
  401: 'cli_sign_in',
  402: 'cli_billing',
  503: 'cli_overloaded',
};

function reasonOf(info: TurnError['codexErrorInfo']): CliFailureReason {
  if (info === null) return 'cli_failed';
  if (typeof info === 'string') return REASONS[info] ?? 'cli_failed';

  const [details] = Object.values(info);
  return STATUS_REASONS[details?.httpStatusCode ?? 0] ?? 'cli_failed';
}

export function failureOf(error: TurnError | undefined): CliFailure {
  if (!error) return { reason: 'cli_failed' };

  const reason = reasonOf(error.codexErrorInfo);
  return {
    reason,
    ...(reason === 'cli_failed' &&
      error.message !== '' && { detail: error.message }),
  };
}

/** When the user can go on: the used up window that opens last. */
export function resetTime({ rateLimits }: RateLimits): string | undefined {
  const times = [rateLimits.primary, rateLimits.secondary].flatMap((window) =>
    window && window.usedPercent >= 100 && window.resetsAt !== null
      ? [window.resetsAt]
      : [],
  );

  return times.length === 0
    ? undefined
    : new Date(Math.max(...times) * 1000).toISOString();
}

/** A session that is gone, archived or open in another program; Codex tells it only in words. */
const MISSING_SESSION = /no rollout found|active writer|archived/i;
export const isSessionMissing = (words: string | undefined): boolean =>
  MISSING_SESSION.test(words ?? '');
