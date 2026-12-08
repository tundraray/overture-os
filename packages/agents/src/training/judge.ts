import {
  JUDGE_BUILTIN_KEY,
  type TestVerdict,
  type Verdict,
} from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import { resolveStart, type StartResolution } from '../start/resolve-start';
import type { Trainer } from './trainer';

import { envelope, MODEL_AUTHOR } from '../model/provider-messages';

/** The most characters of each text the judge's task carries (design-training.md, KD-4). */
const JUDGE_DOCUMENT_MAX_CHARS = 40_000;

const USER_AUTHOR = 'user';

const REASON_MAX_CHARS = 1000;

/** The fields of the judge's answer (judge-agent KD-2): the run-time rule makes it one JSON object of them. */
export const JUDGE_ANSWER_FIELDS = [
  {
    name: 'verdict',
    description: 'The verdict, one of the values the task names',
  },
  { name: 'reason', description: 'Why, in one sentence of at most 25 words' },
] as const;

/** What the judge of one test sees: the user's description, the test, the run's answer and its tool calls. */
export interface TestAnswer {
  readonly description: string;
  readonly task: string;
  readonly expected: string;
  readonly answer: string;
  /** The run's tool calls and those of its subagents with their results, as JSON. */
  readonly calls: string;
}

/** What the judge compares: the past task, its report and re-asks, and the reports and calls of its two replays. */
export interface Pair {
  readonly task: string;
  readonly original: string;
  readonly reAsks: readonly string[];
  readonly base: RunText;
  readonly proposed: RunText;
}

/** A replay as the judge reads it: its report, or its failure, and its tool calls as JSON. */
export interface RunText {
  readonly answer: string;
  readonly calls: string;
}

/** A decided pair: the verdict in terms of the versions and its reason. */
export interface Decision {
  readonly verdict: Verdict;
  readonly reason: string;
}

/** A text cut to the judge's limit, with a note when it was cut. */
function cut(text: string): string {
  return text.length <= JUDGE_DOCUMENT_MAX_CHARS
    ? text
    : `${text.slice(0, JUDGE_DOCUMENT_MAX_CHARS)}\n[Cut: only the first ${JUDGE_DOCUMENT_MAX_CHARS} characters are shown.]`;
}

/** The judge's task on one test run (judge-agent FR-02, KD-3): everything it judges, then the answer it owes. */
export function testBrief(test: TestAnswer): string {
  return [
    'Judge whether this run of the agent gives the expected result of the test.',
    envelope('description of the agent', USER_AUTHOR, cut(test.description)),
    envelope('test task', MODEL_AUTHOR, cut(test.task)),
    envelope('expected result', MODEL_AUTHOR, cut(test.expected)),
    envelope('answer of the run', MODEL_AUTHOR, cut(test.answer)),
    envelope('tool calls of the run', MODEL_AUTHOR, cut(test.calls)),
    'Answer with one JSON object and nothing else: {"verdict": "passed" or "failed", "reason": "…"}.',
  ].join('\n\n');
}

/**
 * The judge's task on one pair (design-training.md, KD-4; judge-agent FR-03): the two replays as run 1 and run 2 in
 * the given order, no version named.
 */
export function pairBrief(pair: Pair, proposedFirst: boolean): string {
  const [first, second] = proposedFirst
    ? [pair.proposed, pair.base]
    : [pair.base, pair.proposed];
  return [
    "Judge which of two new runs of the same past task serves what the user wanted better, or that they are equal. The original task, the report the user got then and the user's later messages show what the user wanted. In the reason, describe the difference itself: never refer to the runs by number or position.",
    envelope('original task', USER_AUTHOR, cut(pair.task)),
    envelope('original report', MODEL_AUTHOR, cut(pair.original)),
    ...(pair.reAsks.length === 0
      ? []
      : [
          envelope(
            "user's messages after the report",
            USER_AUTHOR,
            cut(pair.reAsks.join('\n\n')),
          ),
        ]),
    envelope('answer of run 1', MODEL_AUTHOR, cut(first.answer)),
    envelope('tool calls of run 1', MODEL_AUTHOR, cut(first.calls)),
    envelope('answer of run 2', MODEL_AUTHOR, cut(second.answer)),
    envelope('tool calls of run 2', MODEL_AUTHOR, cut(second.calls)),
    'Answer with one JSON object and nothing else: {"verdict": "first", "second" or "equal", "reason": "…"}.',
  ].join('\n\n');
}

/**
 * The order a pair is shown to its judge, fixed by the past task so that the step reading the verdict knows it:
 * the first hex digit of the past conversation's id is even — the proposed replay goes first.
 */
export function proposedFirstOf(pastConversationId: string): boolean {
  return Number.parseInt(pastConversationId[0] ?? '0', 16) % 2 === 0;
}

/** The judge's answer in terms of the versions, by the order the pair was shown in. */
export function verdictOf(
  better: 'first' | 'second' | 'equal',
  proposedFirst: boolean,
): Verdict {
  if (better === 'equal') return 'equal';
  return (better === 'first') === proposedFirst
    ? 'proposed_better'
    : 'base_better';
}

/** The judge's JSON answer, or `null` when it is not one object with string fields `verdict` and `reason`. */
function answerOf(report: string): { verdict: string; reason: string } | null {
  try {
    const parsed: unknown = JSON.parse(report.trim());
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { verdict, reason } = parsed as Record<string, unknown>;
    return typeof verdict === 'string' && typeof reason === 'string'
      ? { verdict: verdict.trim(), reason: reason.slice(0, REASON_MAX_CHARS) }
      : null;
  } catch {
    return null;
  }
}

const NO_VERDICT = 'The judge gave no valid verdict.';

/**
 * A test's verdict from its finished judge (judge-agent KD-2): `completed` with `passed` or `failed` decides it; any
 * other answer or end leaves the test `unchecked` with the reason.
 */
export function testVerdictOf(
  judge: { readonly completed: boolean; readonly report: string },
  failure: string | null,
): { verdict: TestVerdict; reason: string } {
  if (!judge.completed)
    return { verdict: 'unchecked', reason: failure ?? NO_VERDICT };
  const answer = answerOf(judge.report);
  return answer !== null &&
    (answer.verdict === 'passed' || answer.verdict === 'failed')
    ? { verdict: answer.verdict, reason: answer.reason }
    : { verdict: 'unchecked', reason: NO_VERDICT };
}

/**
 * A pair's verdict from its finished judge (judge-agent KD-2), mapped back to the versions by the order it was shown
 * in; any other answer or end leaves the pair `not_compared` with the reason.
 */
export function pairVerdictOf(
  judge: { readonly completed: boolean; readonly report: string },
  failure: string | null,
  proposedFirst: boolean,
): Decision {
  if (!judge.completed)
    return { verdict: 'not_compared', reason: failure ?? NO_VERDICT };
  const answer = answerOf(judge.report);
  if (
    answer === null ||
    (answer.verdict !== 'first' &&
      answer.verdict !== 'second' &&
      answer.verdict !== 'equal')
  )
    return { verdict: 'not_compared', reason: NO_VERDICT };
  // The model may still name the runs by position: say which was which in this pair.
  const order = proposedFirst
    ? ' (first run: proposed version; second run: base version)'
    : ' (first run: base version; second run: proposed version)';
  return {
    verdict: verdictOf(answer.verdict, proposedFirst),
    reason: answer.reason.slice(0, REASON_MAX_CHARS - order.length) + order,
  };
}

/** The judge's start on behalf of the starter (judge-agent KD-1): the `judge` record, on its version's model. */
export function judgeStart(
  trainer: Trainer,
  ctx: StepContext,
): Promise<StartResolution> {
  return resolveStart(
    {
      ownerId: agentOwner(ctx),
      source: { kind: 'builtin', builtinKey: JUDGE_BUILTIN_KEY },
      callerModel: null,
    },
    trainer.startDeps,
  );
}
