import type {
  Attempt,
  AttemptOutcome,
  RoundEnd,
  Standing,
  TrainingStatus,
} from '@overture-os/contracts';

import { roundStandings } from './recommendations';

interface Side {
  readonly solved: number;
  readonly costPerSolved: number | null;
  readonly tokens?: number;
  readonly durationMs?: number;
}

const side = (numbers: Side): AttemptOutcome['attempt'] => ({
  durationMs: numbers.durationMs ?? 1000,
  steps: 1,
  modelCalls: 1,
  toolCalls: 0,
  subagents: 0,
  depth: 0,
  inputTokens: numbers.tokens ?? 100,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
  errors: {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  },
  reAsks: 0,
  solved: numbers.solved,
  costPerSolved: numbers.costPerSolved,
});

const BASE: Side = { solved: 4, costPerSolved: 0.1 };

/** A passed attempt; the base in its pairs at quality 3.4, four tasks solved at $0.10 each unless given. */
const passed = (
  quality: number,
  attempt: Side,
  base: Side = BASE,
): AttemptOutcome => ({
  assessed: 5,
  tasks: 5,
  passed: true,
  failure: null,
  quality,
  baseQuality: 3.4,
  attempt: side(attempt),
  base: side(base),
  costUsd: 1,
  threshold: 3,
  drop: 0.25,
});

const failed: AttemptOutcome = {
  ...passed(4, { solved: 5, costPerSolved: 0.01 }),
  passed: false,
  failure: 'critical_error',
};

const SAME = { solved: 4, costPerSolved: 0.1 };

const shown = (standing: Standing | null): string | null => {
  if (standing === null) return null;

  return standing.kind === 'recommended'
    ? standing.as.join('+')
    : standing.kind;
};

/** The only round of a training whose attempts ended as `outcomes`, on the versions from 4 on. */
function standingsOf(
  outcomes: readonly (AttemptOutcome | null)[],
  state: { roundEnd?: RoundEnd | null; status?: TrainingStatus } = {},
) {
  const versions = outcomes.map((_, index) => ({
    id: `version-${index + 4}`,
    number: index + 4,
  }));

  const attempts = outcomes.map(
    (outcome, index) =>
      ({
        round: 1,
        number: index + 1,
        versionId: `version-${index + 4}`,
        outcome,
      }) as Attempt,
  );

  return roundStandings({
    training: {
      id: 'training',
      attempts,
      roundEnds: [state.roundEnd ?? null],
    },
    round: 1,
    versions,
    status: state.status ?? 'running',
    spentUsd: 1.5,
  });
}

// Catches: a wrong choice of a recommendation, a tie resolved the wrong way, an attempt not better than the base
//   recommended, a recommendation in a stopped round, a payback without a cost recommendation.
describe('the recommendations of a round', () => {
  it.each<
    [
      string,
      (AttemptOutcome | null)[],
      { roundEnd?: RoundEnd | null; status?: TrainingStatus },
      (string | null)[],
      number | null,
    ]
  >([
    [
      'more solved but dearer -> balanced; as many solved and cheaper -> cost',
      [
        passed(3.4, { solved: 5, costPerSolved: 0.12 }),
        passed(3.4, { solved: 4, costPerSolved: 0.08 }),
      ],
      {},
      ['balanced', 'cost'],
      75,
    ],
    [
      'quality 3.6 and 3.5 over the base 3.4 -> quality picks the higher',
      [passed(3.6, SAME), passed(3.5, SAME)],
      {},
      ['quality', 'better'],
      null,
    ],
    [
      'equal quality -> the lower cost per solved task wins',
      [passed(3.6, SAME), passed(3.6, { solved: 4, costPerSolved: 0.09 })],
      {},
      ['better', 'quality+cost+balanced'],
      150,
    ],
    [
      'equal quality and cost -> fewer tokens, then less time win',
      [
        passed(3.6, { ...SAME, tokens: 100, durationMs: 500 }),
        passed(3.6, { ...SAME, tokens: 90, durationMs: 900 }),
        passed(3.6, { ...SAME, tokens: 90, durationMs: 800 }),
      ],
      {},
      ['better', 'better', 'quality'],
      null,
    ],
    [
      'the base solved nothing -> an attempt that solved one is cheaper',
      [
        passed(
          3.4,
          { solved: 1, costPerSolved: 0.5 },
          { solved: 0, costPerSolved: null },
        ),
      ],
      {},
      ['cost+balanced'],
      null,
    ],
    [
      'none cheaper -> no cost recommendation; failed and not better are named',
      [
        passed(3.7, { solved: 4, costPerSolved: 0.2 }),
        passed(3.4, SAME),
        failed,
      ],
      {},
      ['quality', 'not_better', 'failed_check'],
      null,
    ],
    [
      'a stopped round recommends nothing',
      [passed(3.8, { solved: 5, costPerSolved: 0.05 }), null],
      { roundEnd: 'stopped' },
      ['better', null],
      null,
    ],
    [
      'a training stopped before the round ended recommends nothing',
      [passed(3.8, { solved: 5, costPerSolved: 0.05 })],
      { status: 'stopped' },
      ['better'],
      null,
    ],
    [
      'a failed round waiting for a retry recommends by its assessed attempts',
      [passed(3.8, { solved: 5, costPerSolved: 0.05 }), null],
      { status: 'failed' },
      ['quality+cost+balanced', null],
      30,
    ],
  ])('%s', (_, outcomes, state, standings, payback) => {
    const result = standingsOf(outcomes, state);

    expect(result.standings.map(shown)).toEqual(standings);
    expect(result.payback).toBe(payback);

    expect(result.trainingRound?.recommended).toEqual(
      result.standings.flatMap((standing, index) =>
        standing?.kind === 'recommended'
          ? [
              {
                version: index + 4,
                attempt: index + 1,
                as: standings[index]?.split('+'),
              },
            ]
          : [],
      ),
    );
  });

  it('no assessed attempt -> no round outcome', () => {
    expect(standingsOf([null]).trainingRound).toBeNull();
  });
});
