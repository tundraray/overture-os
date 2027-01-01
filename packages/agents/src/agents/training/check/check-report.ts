import {
  CriterionAnswerSchema,
  type CheckTask,
  type Comparison,
  type ComparisonRow,
} from '@overture-os/contracts';

import { testVerdict } from '../assessment/assessment';
import type {
  CallSequence,
  SequenceStep,
} from '../assessment/behaviour-profile';

import { compareVersions } from './comparison';

const { met } = CriterionAnswerSchema.enum;

/** What a check's report is made of: `versions` and `compareWith` are numbers. */
export interface CheckFacts {
  readonly number: number;
  readonly versions: readonly number[];
  readonly compareWith: number | null;
  readonly tasks: readonly CheckTask[];
  /** The tasks are the tests of a new agent: each gets a verdict. */
  readonly tests: boolean;
  /** The calls of the runs and of the subagents under them. */
  readonly sequences: readonly CallSequence[];
}

/** The versions of a check's answers in their order. */
const answerVersions = ({ versions, compareWith }: CheckFacts): number[] =>
  compareWith === null ? [...versions] : [...versions, compareWith];

/** A number with at most four decimals. */
const shown = (value: number | null): string =>
  value === null ? '-' : String(Number(value.toFixed(4)));

function taskLine(facts: CheckFacts, task: CheckTask, index: number): string {
  const name =
    task.pastConversationId === null
      ? `Test ${index + 1}`
      : `Task ${index + 1} (past task ${task.pastConversationId})`;

  if (task.excluded !== null) return `${name}: left out. ${task.excluded}`;

  const runs = answerVersions(facts).map((version, place) => {
    const { runId, assessment } = task.answers[place]!;

    const verdict =
      facts.tests && assessment !== null ? `${testVerdict(assessment)}, ` : '';

    return `version ${version} - ${verdict}run ${runId}`;
  });

  return `${name}: ${runs.join('; ')}`;
}

function comparisonTable(
  { rows, tasks, criteriaTotal, unverified, version }: Comparison,
  compareWith: number | null,
): string {
  const line = ({
    key,
    base,
    version: own,
    difference,
    change,
  }: ComparisonRow) =>
    `| ${key} | ${shown(base)} | ${shown(own)} | ${shown(difference)} | ${change ?? '-'} |`;

  const against = compareWith === null ? '' : ` against version ${compareWith}`;

  const base =
    compareWith === null
      ? ''
      : `, ${unverified.base} of version ${compareWith}`;

  return [
    `Version ${version}${against}: ${tasks} tasks, ${criteriaTotal} criteria; not verified: ${unverified.version} of version ${version}${base}.`,
    `| measure | version ${compareWith ?? '-'} | version ${version} | difference | change |`,
    '|---|---|---|---|---|',
    ...rows.map(line),
  ].join('\n');
}

/** What is wrong with the answers to one task: the criteria not met or not verified and the critical errors. */
function findings(facts: CheckFacts, task: CheckTask, index: number): string[] {
  return answerVersions(facts).flatMap((version, place) => {
    const assessment = task.answers[place]!.assessment;
    if (assessment === null) return [];

    const at = `- Task ${index + 1}, version ${version}`;

    if (assessment.kind === 'no_answer') {
      return [`${at}, no criterion is met: ${assessment.reason}`];
    }
    if (assessment.kind === 'failed') {
      return [`${at}, no criterion is verified: ${assessment.reason}`];
    }

    return [
      ...assessment.criteria.flatMap(({ answer, reason }, criterion) =>
        answer === met
          ? []
          : [`${at}, criterion ${criterion + 1} ${answer}: ${reason}`],
      ),
      ...assessment.critical.map((error) => `${at}, critical error: ${error}`),
    ];
  });
}

const stepText = ({ tool, server, calls, differentArgs }: SequenceStep) =>
  `${server === null ? '' : `${server}.`}${tool}${calls === 1 ? '' : ` x${calls} (${differentArgs} different arguments)`}`;

/** What each run and each subagent under it called, in order. */
function workLines({ sequences }: CheckFacts): string {
  return sequences
    .map(
      ({ conversation, taskId, steps }) =>
        `- run ${conversation}${taskId === conversation ? '' : `, subagent ${taskId}`}: ${steps.map(stepText).join(', ')}`,
    )
    .join('\n');
}

/**
 * The report of a completed check for the trainer: its versions and tasks, the comparison of each version, then the
 * criteria not met or not verified and the critical errors, and last the calls of the runs with the question what of them
 * a script could do. It names no winner.
 */
export function checkReport(facts: CheckFacts): string {
  const { number, versions, compareWith, tasks } = facts;
  const comparisons = compareVersions(facts);
  const found = tasks.flatMap((task, index) => findings(facts, task, index));

  return [
    `Check ${number} of version ${versions.join(', ')}${compareWith === null ? '' : ` against version ${compareWith}`} has ended. Read a run with read_past_task by its id.`,
    tasks.map((task, index) => taskLine(facts, task, index)).join('\n'),
    ...(comparisons.length === 0
      ? ['Every task was left out, so there is no comparison.']
      : comparisons.map((comparison) =>
          comparisonTable(comparison, compareWith),
        )),
    ...(found.length === 0 ? [] : [`Findings:\n${found.join('\n')}`]),
    ...(facts.sequences.length === 0
      ? []
      : [
          `Calls of the runs in order:\n${workLines(facts)}`,
          'What of this did the agent do again and again without need of judgement? A run_code call is code the agent wrote itself during the run: when several runs did it, open each of these runs with read_past_task by its run id, which shows its subagents too, and compare the code. These runs are a sample of the daily use, so what two of them repeat is worth a script: try it with try_script, propose the version and check it before you finish.',
        ]),
  ].join('\n\n');
}
