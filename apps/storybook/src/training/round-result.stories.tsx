import preview from '#.storybook/preview';

import type { TrainingView } from '@overture-os/contracts';

import { RoundResult } from '@ui/features/training/round-result';
import { roundSummary } from '@ui/features/training/round-summary';

import {
  attempt,
  NOT_BETTER,
  outcome,
  runningTraining,
  trainingView,
} from './data';

function Result({ view }: { view: TrainingView }) {
  return (
    <div className="flex max-w-[480px] flex-col gap-3">
      <RoundResult view={view} summary={roundSummary(view)} />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Training/Round result',
  component: Result,
  args: { view: trainingView() },
  parameters: {
    docs: {
      description: {
        component:
          'The result lines of a training round in its summary, each only when it has something to say: the running attempt and the best so far, the recommendations with their reasons, the recommendations nobody earned or that no attempt is better, the payback, too few judged tasks and how many attempts the round made. A stopped round has no recommendations.',
      },
    },
  },
});

export const Recommended = meta.story();

export const Running = meta.story({ args: { view: runningTraining() } });

export const NoneBetter = meta.story({
  args: {
    view: trainingView({ attempts: [NOT_BETTER], payback: null }),
  },
});

export const FewJudged = meta.story({
  args: {
    view: trainingView({
      roundEnd: 'low_coverage',
      payback: null,
      attempts: [
        attempt(1, {
          outcome: outcome({
            passed: false,
            failure: 'low_coverage',
            assessed: 1,
          }),
          standing: { kind: 'failed_check' },
        }),
      ],
    }),
  },
});

export const NoAttempt = meta.story({
  args: {
    view: trainingView({
      roundEnd: 'nothing_to_improve',
      payback: null,
      attempts: [],
    }),
  },
});
