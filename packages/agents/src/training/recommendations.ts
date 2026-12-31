import {
  RecommendationSchema,
  type Attempt,
  type AttemptOutcome,
  type Recommendation,
  type RoundEnd,
  type Standing,
  type TaskStatus,
  type TrainingRound,
  type TrainingStatus,
  type VersionedAttempt,
} from '@overture-os/contracts';

/** A training's or test run's state from its `trainer` task's status. */
export function trainingStatus(root: TaskStatus): TrainingStatus {
  switch (root) {
    case 'completed':
      return 'done';
    case 'failed':
    case 'stopped':
      return root;
    default:
      return 'running';
  }
}

/** An attempt of the round: its number in the round, its version's number and its outcome, `null` until assessed. */
export interface RoundAttempt {
  readonly number: number;
  readonly version: number;
  readonly outcome: AttemptOutcome | null;
}

/** The recommendations of a round, as its view, the card, its summary and the trainer's history read them. */
export interface RoundRecommendations {
  /** Each attempt's standing, by the position of the attempt; `null` — not assessed. */
  readonly standings: (Standing | null)[];
  /** Solved tasks until the training pays back with the cost recommendation; `null` — none, or not defined. */
  readonly payback: number | null;
  /**
   * The round's assessed attempts and the recommended ones, without its base and end; `null` — no attempt assessed,
   * `recommended` empty — no recommendation.
   */
  readonly trainingRound: Pick<
    TrainingRound,
    'attempts' | 'recommended'
  > | null;
}

/** Comparisons of qualities and costs tolerate the rounding of a division. */
const EPSILON = 1e-9;

const cheaper = (outcome: AttemptOutcome): boolean => {
  const { attempt, base } = outcome;
  if (attempt.costPerSolved === null) return false;

  // A base that solved nothing loses on cost to any attempt that solved a task.
  return (
    base.costPerSolved === null ||
    attempt.costPerSolved + EPSILON < base.costPerSolved
  );
};

/** Whether a passed attempt is better than the base in its pairs by each recommendation's rule. */
const BETTER: Record<Recommendation, (outcome: AttemptOutcome) => boolean> = {
  quality: (outcome) =>
    (outcome.quality ?? 0) > (outcome.baseQuality ?? 0) + EPSILON,
  cost: cheaper,
  balanced: (outcome) =>
    outcome.attempt.solved > outcome.base.solved ||
    (outcome.attempt.solved === outcome.base.solved && cheaper(outcome)),
};

/** Negative — `a` comes first; equal within rounding — zero. */
const order = (a: number, b: number): number =>
  Math.abs(a - b) <= EPSILON ? 0 : a - b;

/** A tie on a recommendation's value: lower cost per solved task, then fewer tokens, then less time. */
const tieBreak = (a: AttemptOutcome, b: AttemptOutcome): number =>
  order(
    a.attempt.costPerSolved ?? Number.POSITIVE_INFINITY,
    b.attempt.costPerSolved ?? Number.POSITIVE_INFINITY,
  ) ||
  order(
    a.attempt.inputTokens + a.attempt.outputTokens,
    b.attempt.inputTokens + b.attempt.outputTokens,
  ) ||
  order(a.attempt.durationMs, b.attempt.durationMs);

/** Each recommendation's order of the attempts better than the base by its rule: the first is chosen. */
const RANK: Record<
  Recommendation,
  (a: AttemptOutcome, b: AttemptOutcome) => number
> = {
  quality: (a, b) => order(b.quality ?? 0, a.quality ?? 0) || tieBreak(a, b),
  cost: tieBreak,
  balanced: (a, b) => b.attempt.solved - a.attempt.solved || tieBreak(a, b),
};

/** A round is stopped when its end says so, or before an end while its training is stopped. */
const stopped = (roundEnd: RoundEnd | null, status: TrainingStatus): boolean =>
  roundEnd === 'stopped' || (roundEnd === null && status === 'stopped');

/** Solved tasks until the training's spend is saved by the cost recommendation; whole tasks, rounded up. */
function paybackOf(outcome: AttemptOutcome, spentUsd: number): number | null {
  const { attempt, base } = outcome;
  if (attempt.costPerSolved === null || base.costPerSolved === null) {
    return null;
  }

  return Math.ceil(
    spentUsd / (base.costPerSolved - attempt.costPerSolved) - EPSILON,
  );
}

/**
 * The three recommendations of a round from its attempts, its end and its training's status: each chooses, among
 * the attempts that passed their check and are better than the base in their pairs by its rule, the first by its
 * order. A stopped round recommends nothing. The training's goal does not change them.
 */
function roundRecommendations(round: {
  readonly attempts: readonly RoundAttempt[];
  readonly roundEnd: RoundEnd | null;
  readonly status: TrainingStatus;
  readonly spentUsd: number;
}): RoundRecommendations {
  const passed = round.attempts.filter(
    (attempt): attempt is RoundAttempt & { outcome: AttemptOutcome } =>
      attempt.outcome?.passed === true,
  );

  const chosen = new Map<Recommendation, (typeof passed)[number]>();
  if (!stopped(round.roundEnd, round.status)) {
    for (const recommendation of RecommendationSchema.options) {
      const [best] = passed
        .filter((attempt) => BETTER[recommendation](attempt.outcome))
        .sort((a, b) => RANK[recommendation](a.outcome, b.outcome));

      if (best !== undefined) chosen.set(recommendation, best);
    }
  }

  const asOf = (attempt: RoundAttempt): Recommendation[] =>
    RecommendationSchema.options.filter((key) => chosen.get(key) === attempt);

  const standings = round.attempts.map((attempt): Standing | null => {
    const { outcome } = attempt;
    if (outcome === null) return null;
    if (!outcome.passed) return { kind: 'failed_check' };

    const as = asOf(attempt);
    if (as.length > 0) return { kind: 'recommended', as };

    return RecommendationSchema.options.some((key) => BETTER[key](outcome))
      ? { kind: 'better' }
      : { kind: 'not_better' };
  });

  const cost = chosen.get('cost');
  const assessed = round.attempts.filter((attempt) => attempt.outcome !== null);
  return {
    standings,
    payback:
      cost === undefined ? null : paybackOf(cost.outcome, round.spentUsd),
    trainingRound:
      assessed.length === 0
        ? null
        : {
            attempts: assessed.length,
            recommended: round.attempts
              .map((attempt) => ({
                version: attempt.version,
                attempt: attempt.number,
                as: asOf(attempt),
              }))
              .filter((attempt) => attempt.as.length > 0),
          },
  };
}

/**
 * A round's attempts that have a version, in order, each with its version's row, and their recommendations by the
 * round's end in `roundEnds`. Every version of the attempts is among `versions`.
 */
export function roundStandings<
  Version extends { readonly id: string; readonly number: number },
>(round: {
  readonly training: {
    readonly id: string;
    readonly attempts: readonly Attempt[];
    readonly roundEnds: readonly (RoundEnd | null)[];
  };
  readonly round: number;
  readonly versions: readonly Version[];
  readonly status: TrainingStatus;
  readonly spentUsd: number;
}): RoundRecommendations & {
  readonly attempts: { attempt: VersionedAttempt; version: Version }[];
} {
  const { training } = round;

  const attempts = training.attempts.flatMap((attempt) => {
    if (attempt.round !== round.round || attempt.versionId === null) return [];

    const version = round.versions.find(({ id }) => id === attempt.versionId);
    if (version === undefined) {
      throw new Error(
        `Training ${training.id} lost its version ${attempt.versionId}`,
      );
    }

    return [{ attempt, version }];
  });

  return {
    attempts,
    ...roundRecommendations({
      attempts: attempts.map(({ attempt, version }) => ({
        number: attempt.number,
        version: version.number,
        outcome: attempt.outcome,
      })),
      roundEnd: training.roundEnds[round.round - 1] ?? null,
      status: round.status,
      spentUsd: round.spentUsd,
    }),
  };
}
