import { JUDGE_BUILTIN_KEY } from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import { REPORT_PLATFORM_RULE } from '../deep/deep-definition';
import { resolveStart, type StartResolution } from '../start/resolve-start';
import type { Trainer } from './trainer';

import { envelope, MODEL_AUTHOR } from '../model/provider-messages';

/** The most characters of each text the judge's task carries (design-training.md, KD-4). */
const JUDGE_DOCUMENT_MAX_CHARS = 40_000;

const USER_AUTHOR = 'user';

const JUDGE_REPORT_RULE = `${REPORT_PLATFORM_RULE} Never count the presence or the absence of this document against a run.`;

/** What the judge of one test sees: the user's description, the test, the run's answer and its tool calls. */
export interface TestAnswer {
  readonly description: string;
  readonly task: string;
  readonly expected: string;
  readonly answer: string;
  /** The run's tool calls and those of its subagents with their results, as JSON. */
  readonly calls: string;
}

/** A past task as the judge of its replays reads it: its task, the report the user got then and the user's re-asks. */
export interface PastTask {
  readonly task: string;
  readonly original: string;
  readonly reAsks: readonly string[];
}

/** A replay as the judge reads it: its report and its tool calls as JSON. */
export interface RunText {
  readonly answer: string;
  readonly calls: string;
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
    'Assess how well this run of the agent gives the expected result of the test.',
    JUDGE_REPORT_RULE,
    envelope('description of the agent', USER_AUTHOR, cut(test.description)),
    envelope('test task', MODEL_AUTHOR, cut(test.task)),
    envelope('expected result', MODEL_AUTHOR, cut(test.expected)),
    envelope('answer of the run', MODEL_AUTHOR, cut(test.answer)),
    envelope('tool calls of the run', MODEL_AUTHOR, cut(test.calls)),
  ].join('\n\n');
}

const PAST_INTENT =
  "The original task, the report the user got then and the user's later messages show what the user wanted.";

/** What the judge sees of the past task a replay repeats. */
function pastEnvelopes(past: PastTask): string[] {
  return [
    envelope('original task', USER_AUTHOR, cut(past.task)),
    envelope('original report', MODEL_AUTHOR, cut(past.original)),
    ...(past.reAsks.length === 0
      ? []
      : [
          envelope(
            "user's messages after the report",
            USER_AUTHOR,
            cut(past.reAsks.join('\n\n')),
          ),
        ]),
  ];
}

/**
 * The judge's task on a pair of a training's attempt (design-training.md, KD-3): the base's and the attempt's
 * replays as run 1 and run 2 in the given order; no version, cost or hypothesis is named.
 */
export function pairBrief(
  past: PastTask,
  base: RunText,
  attempt: RunText,
  attemptFirst: boolean,
): string {
  const [first, second] = attemptFirst ? [attempt, base] : [base, attempt];
  return [
    `Assess two new runs of the same past task, each by the fields of your answer. ${PAST_INTENT} In the reasons, describe each run itself: never refer to the runs by number or position.`,
    JUDGE_REPORT_RULE,
    ...pastEnvelopes(past),
    envelope('answer of run 1', MODEL_AUTHOR, cut(first.answer)),
    envelope('tool calls of run 1', MODEL_AUTHOR, cut(first.calls)),
    envelope('answer of run 2', MODEL_AUTHOR, cut(second.answer)),
    envelope('tool calls of run 2', MODEL_AUTHOR, cut(second.calls)),
  ].join('\n\n');
}

/** The judge's task on the one answer of a pair whose other replay gave no result (KD-3). */
export function answerBrief(past: PastTask, run: RunText): string {
  return [
    `Assess a new run of a past task by the fields of your answer. ${PAST_INTENT}`,
    JUDGE_REPORT_RULE,
    ...pastEnvelopes(past),
    envelope('answer of the run', MODEL_AUTHOR, cut(run.answer)),
    envelope('tool calls of the run', MODEL_AUTHOR, cut(run.calls)),
  ].join('\n\n');
}

/**
 * The order a pair is shown to its judge, fixed by the past task so that the step reading the answer knows it:
 * the first hex digit of the past conversation's id is even — the attempt's replay goes first.
 */
export function attemptFirstOf(pastConversationId: string): boolean {
  return Number.parseInt(pastConversationId[0] ?? '0', 16) % 2 === 0;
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
