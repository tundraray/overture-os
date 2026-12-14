import { describe, expect, it } from 'vitest';
import type {
  AttemptOutcome,
  Recommendation,
  TrainingView,
} from '@overture-os/contracts';
import { roundLine, roundSummary, type RoundSummary } from './round-summary';

type ViewAttempt = TrainingView['attempts'][number];

const texts: TrainingView['base'] = {
  model: null,
  servers: [],
  prompt: 'Instructions',
  subagents: [],
  scripts: [],
  procedures: [],
  skills: [],
};

const side = (solved: number, costPerSolved: number | null) => ({
  durationMs: 1000,
  steps: 0,
  modelCalls: 0,
  toolCalls: 0,
  subagents: 0,
  depth: 0,
  inputTokens: 0,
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
  solved,
  costPerSolved,
});

const outcome = (fields: Partial<AttemptOutcome> = {}): AttemptOutcome => ({
  assessed: 5,
  tasks: 5,
  passed: true,
  failure: null,
  quality: 3.5,
  baseQuality: 3.4,
  attempt: side(5, 1),
  base: side(4, 4),
  costUsd: 0.5,
  threshold: 2.5,
  drop: 0.25,
  ...fields,
});

const attempt = (
  number: number,
  fields: Partial<ViewAttempt> = {},
): ViewAttempt => ({
  number,
  version: number + 1,
  hypothesis: null,
  texts,
  pairs: [],
  outcome: outcome(),
  standing: { kind: 'not_better' },
  canActivate: true,
  activatedAt: null,
  ...fields,
});

const chosen = (number: number, as: Recommendation[], extra = {}) =>
  attempt(number, { standing: { kind: 'recommended', as }, ...extra });

const view = (fields: Partial<TrainingView>): TrainingView => ({
  agent: { id: '00000000-0000-4000-8000-000000000001', name: 'Analyst' },
  startedBy: 'Anna Smith',
  startedAt: '2026-12-14T10:00:00.000Z',
  round: 1,
  baseVersion: 1,
  status: 'done',
  failureReason: null,
  cappedAt: null,
  spentUsd: 1,
  capUsd: 2,
  pool: [],
  activeVersion: 1,
  goal: null,
  attemptLimit: 3,
  openAttempt: null,
  base: texts,
  tasks: [],
  attempts: [],
  payback: null,
  roundEnd: 'attempt_limit',
  ...fields,
});

const assessed = (critical: string[]) => ({
  kind: 'assessed' as const,
  scores: {},
  critical,
  quality: 3,
  reason: 'Checked',
});
const pair = (answer: ViewAttempt['pairs'][number]['attempt']) => ({
  base: assessed([]),
  attempt: answer,
  replay: null,
  solved: null,
});

describe('roundSummary', () => {
  it.each<{
    name: string;
    view: TrainingView;
    pick: (summary: RoundSummary) => unknown;
    expected: unknown;
  }>([
    {
      name: 'the main attempt is the balanced one, listed first',
      view: view({
        attempts: [
          chosen(1, ['quality']),
          chosen(2, ['cost']),
          chosen(3, ['balanced']),
        ],
      }),
      pick: (s) => [s.main, s.recommendations.map(({ attempt }) => attempt)],
      expected: [3, [3, 1, 2]],
    },
    {
      name: 'without a balanced recommendation the main attempt is the quality one',
      view: view({ attempts: [chosen(1, ['cost']), chosen(2, ['quality'])] }),
      pick: (s) => [s.main, s.missing],
      expected: [2, ['balanced']],
    },
    {
      name: 'with only a cost recommendation the main attempt is the cost one, with payback',
      view: view({ attempts: [chosen(2, ['cost'])], payback: 12 }),
      pick: (s) => [s.main, s.missing, s.payback],
      expected: [2, ['quality', 'balanced'], { tasks: 12, attempt: 2 }],
    },
    {
      name: 'an attempt of several recommendations gets one badge and its reasons in badge order',
      view: view({ attempts: [chosen(1, ['balanced', 'cost'])] }),
      pick: (s) => [s.recommendations, s.attempts[0]?.label],
      expected: [
        [
          {
            attempt: 1,
            badge: 'cost_balanced',
            reasons: [
              { kind: 'cost', cost: 1, baseCost: 4, saving: 0.75 },
              { kind: 'balanced_more', solved: 5, assessed: 5, baseSolved: 4 },
            ],
          },
        ],
        { kind: 'best', badge: 'cost_balanced' },
      ],
    },
    {
      name: 'all three recommendations make one badge; a tie in solved tasks is told by the saving',
      view: view({
        attempts: [
          chosen(1, ['cost', 'quality', 'balanced'], {
            outcome: outcome({ base: side(5, 4) }),
          }),
        ],
      }),
      pick: (s) => s.recommendations[0],
      expected: {
        attempt: 1,
        badge: 'all',
        reasons: [
          { kind: 'quality', quality: 3.5, baseQuality: 3.4 },
          { kind: 'cost', cost: 1, baseCost: 4, saving: 0.75 },
          { kind: 'balanced_cheaper', saving: 0.75 },
        ],
      },
    },
    {
      name: 'a passed attempt no recommendation chose is measured against the chosen attempt',
      view: view({
        attempts: [
          chosen(1, ['quality', 'cost', 'balanced']),
          attempt(2, { outcome: outcome({ attempt: side(4, 2) }) }),
        ],
      }),
      pick: (s) => s.attempts[1],
      expected: {
        number: 2,
        label: { kind: 'not_better' },
        check: {
          kind: 'not_best',
          quality: 3.5,
          baseQuality: 3.4,
          why: [
            { kind: 'quality', against: { attempt: 1 } },
            { kind: 'cost', cost: 2, against: { attempt: 1 }, otherCost: 1 },
            {
              kind: 'solved',
              solved: 4,
              against: { attempt: 1 },
              otherSolved: 5,
            },
          ],
        },
      },
    },
    {
      name: 'a passed attempt that solved nothing is measured against the base, without cost and balance',
      view: view({
        status: 'running',
        roundEnd: null,
        attempts: [
          attempt(1, { outcome: outcome({ attempt: side(0, null) }) }),
        ],
      }),
      pick: (s) => s.attempts[0]?.check,
      expected: {
        kind: 'not_best',
        quality: 3.5,
        baseQuality: 3.4,
        why: [
          { kind: 'quality', against: { version: 1 } },
          { kind: 'solved_none' },
        ],
      },
    },
    {
      name: 'while the round runs the chosen attempts are best so far, with no recommendation lines',
      view: view({
        status: 'running',
        roundEnd: null,
        attempts: [
          chosen(1, ['quality']),
          attempt(2, { outcome: null, standing: null }),
        ],
      }),
      pick: (s) => [s.bestSoFar, s.recommendations, s.attempts[1], s.count],
      expected: [
        [{ attempt: 1, badge: 'quality' }],
        [],
        { number: 2, label: { kind: 'running' }, check: null },
        null,
      ],
    },
    {
      name: 'a stopped round has no best labels; its cut attempt is not judged at the cap',
      view: view({
        status: 'stopped',
        roundEnd: null,
        cappedAt: '2026-12-14T11:00:00.000Z',
        attempts: [
          attempt(1, { standing: { kind: 'better' } }),
          attempt(2, { outcome: null, standing: null, canActivate: false }),
        ],
      }),
      pick: (s) => [s.attempts, s.noneBetter, s.line],
      expected: [
        [
          {
            number: 1,
            label: null,
            check: { kind: 'passed', quality: 3.5, baseQuality: 3.4 },
          },
          {
            number: 2,
            label: { kind: 'not_judged' },
            check: { kind: 'not_judged', cause: 'capped', reason: null },
          },
        ],
        false,
        { kind: 'none_better', baseVersion: 1 },
      ],
    },
    {
      name: 'a failed training names its failure on an attempt it cut',
      view: view({
        status: 'failed',
        roundEnd: null,
        failureReason: 'Provider error',
        attempts: [attempt(1, { outcome: null, standing: null })],
      }),
      pick: (s) => s.attempts[0]?.check,
      expected: {
        kind: 'not_judged',
        cause: 'failed',
        reason: 'Provider error',
      },
    },
    {
      name: 'a critical error is named by the position of the first pair that has one',
      view: view({
        attempts: [
          attempt(1, {
            standing: { kind: 'failed_check' },
            outcome: outcome({ passed: false, failure: 'critical_error' }),
            pairs: [
              pair(assessed([])),
              pair(assessed(['Leaked a token'])),
              pair({ kind: 'no_result' }),
            ],
          }),
        ],
      }),
      pick: (s) => s.attempts[0],
      expected: {
        number: 1,
        label: { kind: 'failed_check' },
        check: { kind: 'critical_error', task: 2, error: 'Leaked a token' },
      },
    },
    {
      name: 'an answer without a result is a critical error with no text',
      view: view({
        attempts: [
          attempt(1, {
            standing: { kind: 'failed_check' },
            outcome: outcome({ passed: false, failure: 'critical_error' }),
            pairs: [pair({ kind: 'no_result' })],
          }),
        ],
      }),
      pick: (s) => s.attempts[0]?.check,
      expected: { kind: 'critical_error', task: 1, error: null },
    },
    {
      name: 'an attempt judged on fewer than three tasks marks the summary',
      view: view({
        attempts: [
          attempt(1, {
            standing: { kind: 'failed_check' },
            outcome: outcome({
              passed: false,
              failure: 'low_coverage',
              assessed: 2,
            }),
          }),
        ],
      }),
      pick: (s) => [s.fewAssessed, s.attempts[0]?.check, s.noneBetter],
      expected: [true, { kind: 'low_coverage', assessed: 2, tasks: 5 }, true],
    },
    {
      name: 'a round that reached its limit counts its attempts with no reason',
      view: view({
        attempts: [chosen(1, ['quality']), attempt(2), attempt(3)],
      }),
      pick: (s) => [s.count, s.line],
      expected: [
        { kind: 'count', attempts: 3, limit: 3, reason: null },
        { kind: 'recommended', attempts: [1] },
      ],
    },
    {
      name: 'a round the trainer ended early says it found nothing more',
      view: view({ roundEnd: 'nothing_to_improve', attempts: [attempt(1)] }),
      pick: (s) => [s.count, s.line],
      expected: [
        {
          kind: 'count',
          attempts: 1,
          limit: 3,
          reason: 'nothing_to_improve',
        },
        { kind: 'none_better', baseVersion: 1 },
      ],
    },
    {
      name: 'a round the budget ended after an attempt says so',
      view: view({ roundEnd: 'budget', attempts: [attempt(1)] }),
      pick: (s) => s.count,
      expected: { kind: 'count', attempts: 1, limit: 3, reason: 'budget' },
    },
    {
      name: 'a round the budget ended before its first attempt has no count',
      view: view({ roundEnd: 'budget' }),
      pick: (s) => [s.count, s.line],
      expected: [{ kind: 'no_attempt', reason: 'budget' }, { kind: 'budget' }],
    },
    {
      name: 'a round with no attempt that found nothing to improve says so',
      view: view({ roundEnd: 'nothing_to_improve' }),
      pick: (s) => [s.count, s.line],
      expected: [
        { kind: 'no_attempt', reason: 'nothing_to_improve' },
        { kind: 'nothing_to_improve' },
      ],
    },
    {
      name: 'a round stopped after a message has no count',
      view: view({ status: 'stopped', roundEnd: 'stopped' }),
      pick: (s) => s.count,
      expected: null,
    },
  ])('$name', ({ view: input, pick, expected }) => {
    expect(pick(roundSummary(input))).toEqual(expected);
  });
});

describe('roundLine', () => {
  it('lists a past round’s recommended attempts by number', () => {
    expect(
      roundLine({
        attempts: 3,
        recommended: [
          { version: 4, attempt: 3, as: ['cost'] },
          { version: 2, attempt: 1, as: ['quality', 'balanced'] },
        ],
        baseVersion: 1,
        roundEnd: 'attempt_limit',
      }),
    ).toEqual({ kind: 'recommended', attempts: [1, 3] });
  });
});
