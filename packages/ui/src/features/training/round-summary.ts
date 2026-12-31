import {
  ASSESSED_TASKS_MIN,
  costSaving,
  RecommendationSchema,
  type AttemptOutcome,
  type Recommendation,
  type RoundEnd,
  type TrainingRound,
  type TrainingView,
} from '@overture-os/contracts';

type ViewAttempt = TrainingView['attempts'][number];

/** The words of the recommendations that chose an attempt: one recommendation, a pair, or all three. */
export type BestBadge =
  | 'quality'
  | 'cost'
  | 'balanced'
  | 'quality_cost'
  | 'quality_balanced'
  | 'cost_balanced'
  | 'all';

/** Why a recommendation chose its attempt, in the order of its badge. */
export type RecommendationReason =
  | { kind: 'quality'; quality: number | null; baseQuality: number | null }
  /** `baseCost` `null` — the base solved no task. `saving` — a fraction of the base's cost per solved task. */
  | {
      kind: 'cost';
      cost: number | null;
      baseCost: number | null;
      saving: number | null;
    }
  | {
      kind: 'balanced_more';
      solved: number;
      assessed: number;
      baseSolved: number;
    }
  /** As many tasks solved as the base, each cheaper. */
  | { kind: 'balanced_cheaper'; saving: number | null };

/** What a passed attempt is measured against: another attempt of the round, or the base version. */
export type Against = { attempt: number } | { version: number };

/** Why a passed attempt is not the best, against the attempt each recommendation chose or the base. */
export type Shortfall =
  | { kind: 'quality'; against: Against }
  | {
      kind: 'cost';
      cost: number | null;
      against: Against;
      otherCost: number | null;
    }
  | { kind: 'solved'; solved: number; against: Against; otherSolved: number }
  | { kind: 'solved_same_not_cheaper'; against: Against }
  | { kind: 'solved_none' };

/** An attempt's check line. */
export type CheckLine =
  | { kind: 'passed'; quality: number | null; baseQuality: number | null }
  | {
      kind: 'not_best';
      quality: number | null;
      baseQuality: number | null;
      why: Shortfall[];
    }
  /** `task` — the number of the first task with a critical error; `error` `null` — the answer had no result. */
  | { kind: 'critical_error'; task: number | null; error: string | null }
  | { kind: 'below_threshold'; quality: number | null; threshold: number }
  | {
      kind: 'below_base';
      quality: number | null;
      baseQuality: number | null;
      drop: number;
    }
  | { kind: 'low_coverage'; assessed: number; tasks: number }
  | {
      kind: 'not_judged';
      cause: 'stopped' | 'capped' | 'failed';
      reason: string | null;
    };

/** An attempt's badge; `null` — a passed attempt of a stopped round, which no recommendation could choose. */
export type AttemptLabel =
  | { kind: 'running' }
  | { kind: 'best'; badge: BestBadge }
  | { kind: 'not_better' }
  | { kind: 'failed_check' }
  | { kind: 'not_judged' }
  | null;

export type AttemptSummary = {
  number: number;
  label: AttemptLabel;
  /** `null` — the attempt is still running. */
  check: CheckLine | null;
};

/** Why a round ended before its limit of attempts. */
type EarlyEnd = Extract<
  RoundEnd,
  'nothing_to_improve' | 'budget' | 'low_coverage'
>;

/** How many attempts an ended round made, and why fewer than its limit. */
export type RoundCount =
  | {
      kind: 'count';
      attempts: number;
      limit: number;
      reason: EarlyEnd | null;
    }
  /** The round ended before its first attempt. */
  | { kind: 'no_attempt'; reason: EarlyEnd };

/** The line of a training's card in the feed at the round's end. */
export type RoundLine =
  | { kind: 'recommended'; attempts: number[] }
  | { kind: 'none_better'; baseVersion: number }
  | { kind: EarlyEnd };

export type RoundSummary = {
  /** The attempt of the result's main button: balanced, else quality, else cost recommendation; `null` — none. */
  main: number | null;
  /** The attempt switched on; `null` — none. */
  activated: { attempt: number; at: string } | null;
  attempts: AttemptSummary[];
  /** While the round runs: the attempts recommendations already chose. */
  bestSoFar: { attempt: number; badge: BestBadge }[];
  /** When the training is done: a line per chosen attempt, the main one first, the rest by number. */
  recommendations: {
    attempt: number;
    badge: BestBadge;
    reasons: RecommendationReason[];
  }[];
  /** When the training is done and some recommendation chose an attempt: the ones that chose none. */
  missing: Recommendation[];
  /** The training is done, its attempts were assessed and no recommendation chose one. */
  noneBetter: boolean;
  payback: { tasks: number; attempt: number } | null;
  /** Some attempt was assessed on fewer tasks than a check needs. */
  fewAssessed: boolean;
  /** `null` — the round has not ended, or it was stopped. */
  count: RoundCount | null;
  line: RoundLine;
};

/** Which recommendation's attempt gets the main button, first match wins. */
const MAIN_ORDER: readonly Recommendation[] = ['balanced', 'quality', 'cost'];

function badgeOf(as: readonly Recommendation[]): BestBadge {
  const quality = as.includes('quality');
  const cost = as.includes('cost');
  const balanced = as.includes('balanced');
  if (quality && cost && balanced) return 'all';
  if (quality && cost) return 'quality_cost';
  if (quality && balanced) return 'quality_balanced';
  if (cost && balanced) return 'cost_balanced';

  if (quality) return 'quality';

  return cost ? 'cost' : 'balanced';
}

function notJudgedCause(view: TrainingView): 'failed' | 'capped' | 'stopped' {
  if (view.status === 'failed') return 'failed';

  return view.cappedAt === null ? 'stopped' : 'capped';
}

/** `null` — the round has not ended, or it was stopped. */
function roundCount(
  view: TrainingView,
  roundEnd: RoundEnd | null,
  reason: EarlyEnd | null,
): RoundCount | null {
  if (roundEnd === null) return null;
  if (view.attempts.length === 0 && reason !== null) {
    return { kind: 'no_attempt', reason };
  }

  return {
    kind: 'count',
    attempts: view.attempts.length,
    limit: view.attemptLimit,
    reason,
  };
}

const chosenBy = (attempt: ViewAttempt): Recommendation[] =>
  attempt.standing?.kind === 'recommended' ? attempt.standing.as : [];

function reasonOf(
  recommendation: Recommendation,
  outcome: AttemptOutcome,
): RecommendationReason {
  const saving = costSaving(outcome);
  if (recommendation === 'quality') {
    return {
      kind: 'quality',
      quality: outcome.quality,
      baseQuality: outcome.baseQuality,
    };
  }
  if (recommendation === 'cost') {
    return {
      kind: 'cost',
      cost: outcome.attempt.costPerSolved,
      baseCost: outcome.base.costPerSolved,
      saving,
    };
  }

  return outcome.attempt.solved === outcome.base.solved
    ? { kind: 'balanced_cheaper', saving }
    : {
        kind: 'balanced_more',
        solved: outcome.attempt.solved,
        assessed: outcome.assessed,
        baseSolved: outcome.base.solved,
      };
}

/** The other side of a comparison: the attempt a recommendation chose, else the base in this attempt's pairs. */
type Rival = {
  against: Against;
  solved: number;
  costPerSolved: number | null;
};

function shortfalls(
  outcome: AttemptOutcome,
  rivalOf: (recommendation: Recommendation) => Rival,
): Shortfall[] {
  const quality: Shortfall = {
    kind: 'quality',
    against: rivalOf('quality').against,
  };

  if (outcome.attempt.solved === 0) return [quality, { kind: 'solved_none' }];

  const cost = rivalOf('cost');
  const balanced = rivalOf('balanced');
  return [
    quality,
    {
      kind: 'cost',
      cost: outcome.attempt.costPerSolved,
      against: cost.against,
      otherCost: cost.costPerSolved,
    },
    outcome.attempt.solved === balanced.solved
      ? { kind: 'solved_same_not_cheaper', against: balanced.against }
      : {
          kind: 'solved',
          solved: outcome.attempt.solved,
          against: balanced.against,
          otherSolved: balanced.solved,
        },
  ];
}

function failedLine(
  attempt: ViewAttempt,
  outcome: AttemptOutcome,
  failure: NonNullable<AttemptOutcome['failure']>,
): CheckLine {
  switch (failure) {
    case 'critical_error': {
      // The task is named by its pair's position: the first answer with a critical error, or without a result while
      // the base has one — a pair without both results is not assessed.
      const index = attempt.pairs.findIndex(
        ({ base, attempt: answer }) =>
          (answer?.kind === 'no_result' && base?.kind !== 'no_result') ||
          (answer?.kind === 'assessed' && answer.critical.length > 0),
      );

      const answer = attempt.pairs[index]?.attempt;
      return {
        kind: 'critical_error',
        task: index === -1 ? null : index + 1,
        error:
          answer?.kind === 'assessed' ? (answer.critical[0] ?? null) : null,
      };
    }
    case 'below_threshold':
      return {
        kind: 'below_threshold',
        quality: outcome.quality,
        threshold: outcome.threshold,
      };
    case 'below_base':
      return {
        kind: 'below_base',
        quality: outcome.quality,
        baseQuality: outcome.baseQuality,
        drop: outcome.drop,
      };
    case 'low_coverage':
      return {
        kind: 'low_coverage',
        assessed: outcome.assessed,
        tasks: outcome.tasks,
      };
  }
}

/**
 * The line of a training's card at its round's end: the recommended attempts, or why none is. From a training's view
 * and from the `notice` that sums a past round up.
 */
export function roundLine(
  round: Pick<TrainingRound, 'attempts' | 'recommended' | 'baseVersion'> & {
    roundEnd: RoundEnd | null;
  },
): RoundLine {
  if (round.recommended.length > 0) {
    return {
      kind: 'recommended',
      attempts: round.recommended
        .map(({ attempt }) => attempt)
        .sort((a, b) => a - b),
    };
  }
  if (round.attempts > 0) {
    return { kind: 'none_better', baseVersion: round.baseVersion };
  }

  return round.roundEnd === 'budget' || round.roundEnd === 'low_coverage'
    ? { kind: round.roundEnd }
    : { kind: 'nothing_to_improve' };
}

/** Everything the training tab and its latest feed card say about a training's latest round, from its view. */
export function roundSummary(view: TrainingView): RoundSummary {
  const done = view.status === 'done';
  // A stopped round has no recommendations, so its passed attempts are measured by nothing.
  const recommends = view.status !== 'stopped' && view.roundEnd !== 'stopped';

  const chosen = view.attempts.filter(
    (attempt) => chosenBy(attempt).length > 0,
  );

  const byRecommendation = (recommendation: Recommendation) =>
    chosen.find((attempt) => chosenBy(attempt).includes(recommendation));

  const main =
    MAIN_ORDER.map(byRecommendation).find((attempt) => attempt !== undefined)
      ?.number ?? null;

  const baseRival = (outcome: AttemptOutcome): Rival => ({
    against: { version: view.baseVersion },
    solved: outcome.base.solved,
    costPerSolved: outcome.base.costPerSolved,
  });

  const rivalOf =
    (outcome: AttemptOutcome) =>
    (recommendation: Recommendation): Rival => {
      const rival = byRecommendation(recommendation);
      return rival?.outcome == null
        ? baseRival(outcome)
        : {
            against: { attempt: rival.number },
            solved: rival.outcome.attempt.solved,
            costPerSolved: rival.outcome.attempt.costPerSolved,
          };
    };

  const attempts = view.attempts.map((attempt): AttemptSummary => {
    const { number, outcome } = attempt;
    if (outcome === null) {
      return view.status === 'running'
        ? { number, label: { kind: 'running' }, check: null }
        : {
            number,
            label: { kind: 'not_judged' },
            check: {
              kind: 'not_judged',
              cause: notJudgedCause(view),
              reason: view.status === 'failed' ? view.failureReason : null,
            },
          };
    }
    if (outcome.failure !== null) {
      return {
        number,
        label: { kind: 'failed_check' },
        check: failedLine(attempt, outcome, outcome.failure),
      };
    }

    const passed = {
      quality: outcome.quality,
      baseQuality: outcome.baseQuality,
    };

    const as = chosenBy(attempt);
    if (as.length > 0) {
      return {
        number,
        label: { kind: 'best', badge: badgeOf(as) },
        check: { kind: 'passed', ...passed },
      };
    }

    return recommends
      ? {
          number,
          label: { kind: 'not_better' },
          check: {
            kind: 'not_best',
            ...passed,
            why: shortfalls(outcome, rivalOf(outcome)),
          },
        }
      : { number, label: null, check: { kind: 'passed', ...passed } };
  });

  const ordered = [...chosen].sort(
    (a, b) =>
      Number(b.number === main) - Number(a.number === main) ||
      a.number - b.number,
  );

  const recommendations = done
    ? ordered.flatMap((attempt) => {
        const { outcome } = attempt;
        if (outcome === null) return [];

        const as = RecommendationSchema.options.filter((recommendation) =>
          chosenBy(attempt).includes(recommendation),
        );

        return [
          {
            attempt: attempt.number,
            badge: badgeOf(as),
            reasons: as.map((recommendation) =>
              reasonOf(recommendation, outcome),
            ),
          },
        ];
      })
    : [];

  const assessed = view.attempts.filter(({ outcome }) => outcome !== null);
  const costAttempt = byRecommendation('cost')?.number;

  const activated = view.attempts.find(
    ({ activatedAt }) => activatedAt !== null,
  );

  const roundEnd = view.roundEnd === 'stopped' ? null : view.roundEnd;
  const reason = roundEnd === 'attempt_limit' ? null : roundEnd;

  return {
    main,
    activated:
      activated !== undefined && activated.activatedAt !== null
        ? { attempt: activated.number, at: activated.activatedAt }
        : null,
    attempts,
    bestSoFar:
      view.status === 'running'
        ? chosen.map((attempt) => ({
            attempt: attempt.number,
            badge: badgeOf(chosenBy(attempt)),
          }))
        : [],
    recommendations,
    missing:
      done && chosen.length > 0
        ? RecommendationSchema.options.filter(
            (recommendation) => byRecommendation(recommendation) === undefined,
          )
        : [],
    noneBetter: done && assessed.length > 0 && chosen.length === 0,
    payback:
      done && view.payback !== null && costAttempt !== undefined
        ? { tasks: view.payback, attempt: costAttempt }
        : null,
    fewAssessed: assessed.some(
      ({ outcome }) =>
        outcome !== null && outcome.assessed < ASSESSED_TASKS_MIN,
    ),
    count: roundCount(view, roundEnd, reason),
    line: roundLine({
      attempts: assessed.length,
      recommended: chosen.map((attempt) => ({
        version: attempt.version,
        attempt: attempt.number,
        as: chosenBy(attempt),
      })),
      baseVersion: view.baseVersion,
      roundEnd,
    }),
  };
}
