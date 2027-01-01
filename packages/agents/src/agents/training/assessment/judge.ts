import { envelope, MODEL_AUTHOR } from '../../../model';
import { REPORT_PLATFORM_RULE } from '../../../start';

/** The most characters of each text the judge's task carries. */
const JUDGE_DOCUMENT_MAX_CHARS = 40_000;

const USER_AUTHOR = 'user';

const JUDGE_REPORT_RULE = `${REPORT_PLATFORM_RULE} Never count the presence or the absence of this document against an answer.`;

/** What the answers are to: a past task of the agent, or a test of a new one. */
export type JudgedTask =
  | {
      readonly kind: 'past';
      readonly task: string;
      /** The report the user got then. */
      readonly original: string;
      readonly reAsks: readonly string[];
    }
  | {
      readonly kind: 'test';
      readonly task: string;
      /** What the user asked the agent for. */
      readonly description: string;
    };

/** A run's answer as the judge reads it: its report and its tool calls as JSON. */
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

function taskEnvelopes(judged: JudgedTask): string[] {
  if (judged.kind === 'test') {
    return [
      envelope(
        'description of the agent',
        USER_AUTHOR,
        cut(judged.description),
      ),
      envelope('task', MODEL_AUTHOR, cut(judged.task)),
    ];
  }

  return [
    envelope('task', USER_AUTHOR, cut(judged.task)),
    envelope('original report', MODEL_AUTHOR, cut(judged.original)),
    ...(judged.reAsks.length === 0
      ? []
      : [
          envelope(
            "user's messages after the original report",
            USER_AUTHOR,
            cut(judged.reAsks.join('\n\n')),
          ),
        ]),
  ];
}

/**
 * The judge's task: the task, its criteria and the answers by number in the order given. Nothing in it says which
 * version of the agent gave an answer or what it cost.
 */
export function judgeBrief(
  judged: JudgedTask,
  criteria: readonly string[],
  answers: readonly RunText[],
): string {
  return [
    `Assess each answer to the same task by the fields of your answer. Answers: ${answers.length}. In the reasons, describe each answer itself: never refer to the answers by number or position.`,
    ...(judged.kind === 'past'
      ? [
          "The original report and the user's later messages show what the user wanted.",
        ]
      : []),
    JUDGE_REPORT_RULE,
    ...taskEnvelopes(judged),
    envelope(
      'criteria',
      MODEL_AUTHOR,
      criteria.map((text, index) => `${index + 1}. ${text}`).join('\n'),
    ),
    ...answers.flatMap(({ answer, calls }, index) => [
      envelope(`answer ${index + 1}`, MODEL_AUTHOR, cut(answer)),
      envelope(`tool calls of answer ${index + 1}`, MODEL_AUTHOR, cut(calls)),
    ]),
  ].join('\n\n');
}

/**
 * The order the answers to the task number `taskIndex` are shown in, as positions in the list of versions: the list
 * turned by the number of the task, so no version always goes first and a later step knows the order without a record.
 */
export function shownOrder(taskIndex: number, versions: number): number[] {
  return Array.from(
    { length: versions },
    (_, index) => (index + taskIndex) % versions,
  );
}
