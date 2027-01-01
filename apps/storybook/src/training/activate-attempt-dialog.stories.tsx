import preview from '#.storybook/preview';
import { http } from 'msw';
import { fn, screen, userEvent } from 'storybook/test';

import { libraryApi } from '@overture-os/client';
import type { TrainingView } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { ActivateAttemptDialog } from '@ui/features/training/activate-attempt-dialog';
import { roundSummary } from '@ui/features/training/round-summary';
import { text } from '../testing/play';

import {
  AGENT,
  attempt,
  BASE_TEXTS,
  FAILED_CHECK,
  TRAINING,
  trainingView,
} from './data';

function Activate({
  view,
  number,
  onConfirm,
}: {
  view: TrainingView;
  number: number;
  onConfirm: () => Promise<void>;
}) {
  const chosen = view.attempts.find((one) => one.number === number)!;
  return (
    <ActivateAttemptDialog
      view={view}
      summary={roundSummary(view)}
      attempt={chosen}
      open
      onOpenChange={fn()}
      onConfirm={onConfirm}
    />
  );
}

const plain = trainingView({
  attempts: [attempt(1, { texts: { ...BASE_TEXTS, prompt: 'Shorter.' } })],
});

const meta = preview.meta({
  title: 'Blocks/Training/Activate attempt dialog',
  component: Activate,
  args: { view: plain, number: 1, onConfirm: fn(() => Promise.resolve()) },
  parameters: {
    docs: {
      story: { inline: false, height: '360px' },
      description: {
        component:
          'The confirmation of “Make active”: the version that becomes active and the one it replaces. It warns when the attempt failed its quality check, and names the skills the version writes anew, which become the personal skills of the person who started the training. A refusal stays in the window as a form error. The confirm button is not destructive.',
      },
    },
  },
});

export const Plain = meta.story();

export const FailedCheckWithNewSkill = meta.story({
  tags: ['!autodocs'],
  args: { view: trainingView({ attempts: [FAILED_CHECK] }), number: 3 },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  args: {
    onConfirm: async () => {
      await libraryApi.activateTraining(AGENT, TRAINING, 4);
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/library/:id/training/:trainingId/activate', () =>
        apiError(409, 'TRAINING_BASE_CHANGED', 'Base changed'),
      ),
    );
  },
  play: async () => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('library.training.activate'),
      }),
    );
  },
});
