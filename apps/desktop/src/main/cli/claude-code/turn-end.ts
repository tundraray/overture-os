import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { CliFailure, CliFailureReason } from '@overture-os/contracts';
import { z } from 'zod';
import type { CliEnd } from '../adapter';

type AssistantError = NonNullable<
  Extract<SDKMessage, { type: 'assistant' }>['error']
>;
type Report = Extract<SDKMessage, { type: 'result' }>;

/** A record of the program about a message it was given; the types of its SDK do not name it. */
type Lifecycle = {
  type: 'command_lifecycle';
  command_uuid: string;
  state: string;
};
export type ProgramMessage = SDKMessage | Lifecycle;

const REASONS: Partial<Record<AssistantError, CliFailureReason>> = {
  authentication_failed: 'cli_sign_in',
  oauth_org_not_allowed: 'cli_sign_in',
  cloud_credential_error: 'cli_sign_in',
  rate_limit: 'cli_limit',
  overloaded: 'cli_overloaded',
  billing_error: 'cli_billing',
  account_on_hold: 'cli_billing',
};
const OVERLOADED = 529;

/** A hook of the user has kept a message from the model; the types of the SDK do not name the field. */
const BlockedSchema = z.object({
  prompt_submit_outcome: z.object({
    kind: z.enum(['blocked_by_hook', 'stopped_by_hook']),
    reason: z.string().optional(),
  }),
});

const isoTime = (seconds: number) => new Date(seconds * 1000).toISOString();

const textOf = (report: Report): string =>
  report.subtype === 'success' ? report.result : report.errors.join('\n');

/**
 * Decides when the turn is over: a report is not enough, for a sub-agent in the background wakes the program for one
 * more answer, and a message that came at the very end starts one. `spentUsd` — what the session has cost before this turn.
 */
export function openTurnEnd(spentUsd = 0) {
  /** The messages the program has not named as read. */
  const unread = new Set<string>();
  let reported = false;
  let isIdle = false;
  let interrupted = false;
  let costUsd: number | undefined;
  let error: AssistantError | undefined;
  let resetAt: string | undefined;
  let blocked: string | undefined;

  const withCost = (end: CliEnd): CliEnd => ({
    ...end,
    ...(costUsd !== undefined && { costUsd }),
  });

  function failureOf(report: Report): CliFailure {
    const detail = textOf(report);
    const startup =
      report.subtype === 'success' ? undefined : report.startup_failure_reason;
    if (startup === 'resume_target_not_found')
      return { reason: 'cli_session_missing' };
    if (startup === 'cli_version_too_old') return { reason: 'cli_outdated' };
    if (startup === 'org_signin_ended') return { reason: 'cli_sign_in' };
    const isOverloaded =
      report.subtype === 'success' && report.api_error_status === OVERLOADED;
    const reason = isOverloaded
      ? 'cli_overloaded'
      : ((error && REASONS[error]) ?? 'cli_failed');
    return {
      reason,
      ...(reason === 'cli_limit' && resetAt !== undefined && { resetAt }),
      ...(reason === 'cli_failed' && detail !== '' && { detail }),
    };
  }

  function onReport(report: Report): CliEnd | undefined {
    reported = true;
    // A session the program could not count from its beginning starts from zero.
    const total = report.total_cost_usd;
    costUsd = total < spentUsd ? total : total - spentUsd;
    for (const id of report.user_message_uuids ?? []) unread.delete(id);
    if (interrupted) return { outcome: 'interrupted' };
    if (blocked !== undefined)
      return {
        outcome: 'failed',
        reason: 'cli_hook_blocked',
        ...(blocked !== '' && { detail: blocked }),
      };
    return report.is_error
      ? { outcome: 'failed', ...failureOf(report) }
      : undefined;
  }

  function onMessage(message: ProgramMessage): CliEnd | undefined {
    switch (message.type) {
      case 'command_lifecycle':
        // A command of the program itself is read without a report that names it.
        if (['completed', 'cancelled'].includes(message.state))
          unread.delete(message.command_uuid);
        return undefined;
      case 'assistant':
        if (message.parent_tool_use_id === null) error = message.error;
        return undefined;
      case 'rate_limit_event': {
        const { status, resetsAt } = message.rate_limit_info;
        if (status === 'rejected' && resetsAt !== undefined)
          resetAt = isoTime(resetsAt);
        return undefined;
      }
      case 'result':
        return onReport(message);
      case 'system':
        break;
      default:
        return undefined;
    }
    if (message.subtype === 'api_retry' && message.usage_limit)
      resetAt = isoTime(message.usage_limit.resets_at);
    if (message.subtype === 'informational') {
      const { data } = BlockedSchema.safeParse(message);
      if (data) blocked = data.prompt_submit_outcome.reason ?? '';
    }
    if (message.subtype === 'session_state_changed')
      isIdle = message.state === 'idle';
    return undefined;
  }

  return {
    give: (id: string) => unread.add(id),
    /** The end of the turn, once the message is the last one it waits for. */
    take(message: ProgramMessage): CliEnd | undefined {
      const end = onMessage(message);
      if (end) return withCost(end);
      if (!isIdle || !reported || unread.size > 0) return undefined;
      return withCost({ outcome: 'completed' });
    },
    /** The user stops the turn: its next report ends it. */
    interrupt: () => {
      interrupted = true;
    },
  };
}
