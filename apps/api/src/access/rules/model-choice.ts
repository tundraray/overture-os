import type { ModelVerdict, ProviderReadiness } from '@overture-os/agents';
import type {
  ModelRefusedReason,
  ModelUnavailableReason,
  ReasoningLevel,
} from '@overture-os/contracts';

export interface ModelChoiceInput {
  /** `AccessGate.model` of the employee and the chosen model: rights, catalogue with its reasoning levels, and quota. */
  readonly verdict: ModelVerdict;
  /** The readiness of the chosen model's provider. */
  readonly readiness: ProviderReadiness;
  readonly reasoning: ReasoningLevel;
}

/** `unavailableReason` of "My access" and of a refused choice: `null` for a ready provider. */
export function unavailableReasonOf(
  readiness: ProviderReadiness,
): ModelUnavailableReason | null {
  return readiness === 'ready' ? null : `provider_${readiness}`;
}

/**
 * Why the employee may not choose the model and level for a conversation (turn-context KD-2, AC-02.4, AC-02.5): the
 * verdict's reason, then the provider's, then a level the model does not have — one outside its levels, or `off`
 * on a model with levels (model-catalogue runtime KD-7); `null` — the choice stands.
 */
export function modelChoiceRefusal(
  input: ModelChoiceInput,
): ModelRefusedReason | null {
  if (input.verdict.kind === 'refused') return input.verdict.reason;
  const unavailable = unavailableReasonOf(input.readiness);
  if (unavailable !== null) return unavailable;
  const levels = input.verdict.reasoningLevels;
  const levelTaken =
    input.reasoning === 'off'
      ? levels.length === 0
      : levels.includes(input.reasoning);
  return levelTaken ? null : 'reasoning_not_supported';
}
