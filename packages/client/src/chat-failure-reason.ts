import {
  CliFailureReasonSchema,
  ProviderRefusalReasonSchema,
  type AgentFailureReason,
  type CliFailureReason,
} from '@overture-os/contracts';

/** The failure reasons of a model provider (model-providers UXRD MC-9). */
const PROVIDER_FAILURE_REASONS = [
  ...ProviderRefusalReasonSchema.options,
  'provider_key_rejected',
  'provider_unavailable',
  'provider_tools_rejected',
] as const satisfies readonly AgentFailureReason[];
export type ProviderFailureReason = (typeof PROVIDER_FAILURE_REASONS)[number];

export const isProviderFailureReason = (
  reason: string | null,
): reason is ProviderFailureReason =>
  PROVIDER_FAILURE_REASONS.some((known) => known === reason);

/** Failure reasons of the conversation's root that read as the reply error block TH-08. */
const CHAT_FAILURE_REASONS = [
  'model_error',
  'model_refused',
  'empty_answer',
  'answer_limit',
  'model_not_allowed',
  'model_not_connected',
  'no_models_allowed',
  'model_disabled',
  'tools_not_supported',
  'turn_limit',
  ...PROVIDER_FAILURE_REASONS,
] as const;
export type ChatFailureReason = (typeof CHAT_FAILURE_REASONS)[number];

export const isChatFailureReason = (
  reason: string | null,
): reason is ChatFailureReason =>
  CHAT_FAILURE_REASONS.some((known) => known === reason);

/** Why a turn of a CLI failed, except the message the user's own hook blocked: that one is a line, not a failed reply. */
export type CliReplyFailure = Exclude<CliFailureReason, 'cli_hook_blocked'>;

export const isCliReplyFailure = (
  reason: string | null,
): reason is CliReplyFailure =>
  reason !== 'cli_hook_blocked' &&
  CliFailureReasonSchema.safeParse(reason).success;
