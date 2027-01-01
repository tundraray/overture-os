import preview from '#.storybook/preview';

import {
  OneAnswerScores,
  PairScores,
  type AnswerOutcome,
  type PairAnswer,
} from '@ui/features/training/answer-scores';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { pressButton } from '../testing/play';

import { assessed, UNASSESSED, WRONG_GATEWAY } from './data';

const PASSED: AnswerOutcome = { state: 'ok', label: 'passed' };
const FAILED: AnswerOutcome = { state: 'failed', label: 'failed' };

const run = (name: string) => ({ agentId: 'a1', label: 'Run', name });

const meta = preview.meta({
  title: 'Blocks/Training/Answer scores',
  component: OneAnswerScores,
  args: {
    name: 'First version',
    assessment: assessed(3.7),
    outcome: PASSED,
    reason: null,
    run: run('Run of test 1, First version'),
    scoresName: 'Scores of test 1, First version',
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-md">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'How one answer of an agent, or a pair of answers to one task, was assessed: quality as a number, the outcome as a badge, the critical errors, the reason and the folded scores by dimension, from 0 to 4. A training attempt shows the pair and a test round shows one answer, so the user sees one scale in both places.',
          '',
          '**When not.** A verdict with nothing behind it is a state badge alone: the badge says the outcome only, without the number and the dimensions.',
          '',
          '**Variants.** *One answer*: a test round, its outcomes “passed”, “failed” and “not checked”; several rounds of one test stand one under another below the task and what is expected. *Pair*: a task of a training attempt, the version the training started from and the attempt, outcomes “solved”, “not solved”, “critical error” and “not judged”, with tool calls and cost as “before → after”.',
          '',
          '**Text.** The assessment writes the reason and the critical errors: they are shown as they are, never translated or cut. The task wraps, it is not truncated. Numbers follow the interface language, quality with one decimal; no quality yet is “—”. No text names a judge: there is the assessment, and its text is the reason.',
          '',
          '**Keyboard and focus.** Tab goes through the run link of each answer, then “Scores”. Enter or Space opens the scores; focus stays on the button.',
          '',
          '**Read out.** A task is a list item. The answer line reads as one phrase, “{name}: quality {q}, {outcome}”. The run link is named for its task or test and version, the disclosure “Scores of task {n}” or “Scores of test {n}, {round}” with `aria-expanded`. The table has a caption, “Scores by dimension, 0 to 4”, for a screen reader, and the dimension is the row header. Colour is never alone: the outcome is an icon and a word, a critical error an icon and words.',
        ].join('\n'),
      },
    },
  },
});

export const Passed = meta.story();

export const ScoresOpen = meta.story({
  play: pressButton('Scores of test 1, First version'),
  tags: ['!autodocs'],
});

/** The answer still waits for its assessment. */
export const Awaiting = meta.story({
  args: { assessment: null, outcome: null },
});

export const CriticalError = meta.story({
  args: { assessment: WRONG_GATEWAY, outcome: FAILED },
});

/** The run failed or ended without an answer: no scores to open. */
export const NoResult = meta.story({
  args: { assessment: { kind: 'no_result' }, outcome: FAILED },
});

export const NotAssessed = meta.story({
  args: {
    assessment: UNASSESSED,
    outcome: { state: 'off', label: 'not checked' },
  },
});

const side = (
  name: string,
  overrides: Partial<PairAnswer> = {},
): PairAnswer => ({
  name,
  assessment: assessed(3.3),
  outcome: { state: 'off', label: 'not solved' },
  run: { agentId: 'a1', label: 'Replay', name: `Replay of task 1 on ${name}` },
  critical: (text) => `Critical error, ${name}: ${text}`,
  reason: (text) => `Reason, ${name}: ${text}`,
  ...overrides,
});

const pair = (base: PairAnswer, attempt: PairAnswer) => ({
  render: () => (
    <PairScores
      answers={[base, attempt]}
      numbers="Calls 14 → 9 · Cost $0.21 → $0.18"
      scoresName="Scores of task 1"
    />
  ),
});

const SOLVED: AnswerOutcome = { state: 'ok', label: 'solved' };

export const Pair = meta.story(
  pair(
    side('version 3'),
    side('attempt 2', { assessment: assessed(3.7), outcome: SOLVED }),
  ),
);

export const PairScoresOpen = meta.story({
  ...pair(
    side('version 3'),
    side('attempt 2', { assessment: assessed(3.7), outcome: SOLVED }),
  ),
  play: pressButton('Scores of task 1'),
  tags: ['!autodocs'],
});

export const PairCriticalError = meta.story(
  pair(
    side('version 3', {
      assessment: WRONG_GATEWAY,
      outcome: { state: 'failed', label: 'critical error' },
    }),
    side('attempt 2', {
      assessment: UNASSESSED,
      outcome: { state: 'off', label: 'not judged' },
    }),
  ),
);

export const PairAwaiting = meta.story(
  pair(
    side('version 3'),
    side('attempt 2', { assessment: null, outcome: null, run: null }),
  ),
);

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  args: { assessment: WRONG_GATEWAY, outcome: FAILED },
});
