import preview from '#.storybook/preview';
import { useState } from 'react';
import { fn } from 'storybook/test';

import type { TrainingView } from '@overture-os/contracts';

import { roundSummary } from '@ui/features/training/round-summary';
import {
  TrainingAttempts,
  type OpenedAttempts,
} from '@ui/features/training/training-attempt';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { press } from '../testing/play';

import { attempt, runningTraining, trainingView } from './data';

type AttemptsProps = {
  view: TrainingView;
  mainButton?: number | null;
  opened?: OpenedAttempts;
};

function Attempts({ view, mainButton = null, opened = {} }: AttemptsProps) {
  const [chosen, setChosen] = useState(opened);
  return (
    <TrainingAttempts
      view={view}
      summary={roundSummary(view)}
      mainButton={mainButton}
      opened={chosen}
      onToggle={(key, open) =>
        setChosen((previous) => ({ ...previous, [key]: open }))
      }
      onActivate={fn()}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Training/Training attempt',
  component: Attempts,
  args: { view: trainingView(), mainButton: 1 },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-[480px]">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The attempts of the latest training round on the “Training” tab: each the candidate version, its hypothesis, the result of its quality check, the main numbers against the version the training started from, and “Make active”. The head is always visible and answers whether the attempt is better or worse, so attempts are compared by their heads without opening them. The details (hypothesis, changes, numbers, tasks) open on demand.',
          '',
          '**When not.** The round table of the “Test” tab has one row per round, without hypothesis and changes.',
          '',
          '**Variants.** *Running*: the status badge; until there is a version, “The trainer is preparing a version”; with a version, hypothesis and changes are open without a disclosure and tasks appear with their assessments. *Judged*: the whole head, details on demand. *Not judged* (the work ended first: limit, stop, failure): the check line says why; no numbers line, no action, no number table.',
          '',
          '**Which opens and which acts.** The attempt behind the result’s main button opens by default and has no button in its head; every other judged attempt is collapsed. A passed, not better or failed attempt can still be made active. Once one attempt is active, the others lose the button. An attempt that never got a version leaves the list. A refused activation stays in the confirmation window and the button stays. A stopped round has no recommendations, so no attempt carries the best badge.',
          '',
          '**Text.** The trainer writes the hypothesis, the changes and the reasons, and the platform names skills, scripts, models and servers: all shown as they are. The badge of the best attempt carries every recommendation that chose it, even when longer than three words; it wraps under the title and is never cut. The check line is one sentence, the reason after a colon. A saving reads “{p}% cheaper”, a rise “{p}% more expensive”.',
          '',
          '**Keyboard and focus.** “Details” keeps focus when it opens and closes, and so does the text of a skill. The choice of open attempts holds while the tab is open and survives a re-read. An attempt that leaves the list holds nothing focusable, so focus is not lost.',
          '',
          '**Read out.** An attempt is an `article` named by its title. The disclosure is named “Details of attempt {k}” or “Collapse attempt {k}” with `aria-expanded`, the action “Make active: attempt {k}”. The hypothesis is a description list. A change of the badge is not announced: the tab decides what to say.',
        ].join('\n'),
      },
    },
  },
});

/** The best attempt behind the main button, one not better and one that failed the check. */
export const Judged = meta.story();

export const DetailsOpen = meta.story({
  args: { opened: { '1:1': true, '1:2': false, '1:3': false } },
  tags: ['!autodocs'],
});

export const FailedCheckOpen = meta.story({
  args: { view: trainingView(), opened: { '1:1': false, '1:3': true } },
  tags: ['!autodocs'],
});

export const SkillTextOpen = meta.story({
  args: {
    view: trainingView({ attempts: [attempt(1)] }),
    opened: { '1:1': true },
  },
  play: press('li button[aria-expanded="false"]'),
  tags: ['!autodocs'],
});

/** The first attempt judged, the second being judged, the third without a version yet. */
export const Running = meta.story({
  args: { view: runningTraining(), mainButton: null },
});

export const Activated = meta.story({
  args: {
    view: trainingView({
      activeVersion: 4,
      attempts: [
        attempt(1, {
          activatedAt: '2026-10-28T12:30:00.000Z',
          canActivate: false,
        }),
        attempt(2),
      ],
    }),
    mainButton: null,
  },
});

/** The budget ran out before the second attempt was judged. */
export const NotJudged = meta.story({
  args: {
    view: trainingView({
      status: 'stopped',
      cappedAt: '2026-10-28T11:00:00.000Z',
      roundEnd: null,
      attempts: [
        attempt(1, { standing: null }),
        attempt(2, {
          outcome: null,
          standing: null,
          canActivate: false,
        }),
      ],
    }),
    mainButton: null,
  },
});

export const Narrow = meta.story({
  args: { opened: { '1:1': true } },
  globals: { viewport: { value: 'mobile2' } },
});
