import preview from '#.storybook/preview';

import type { TestRunView } from '@overture-os/contracts';

import { TestRunRounds } from '@ui/features/training/test-run-rounds';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { press } from '../testing/play';

import { testRunView, workingTestRun } from './data';

function Rounds({ view }: { view: TestRunView }) {
  return (
    <div className="flex max-w-[480px] flex-col gap-6">
      <TestRunRounds view={view} agent={view.agent!} />
    </div>
  );
}

const deleted = testRunView();

const meta = preview.meta({
  title: 'Blocks/Training/Test run rounds',
  component: Rounds,
  args: { view: testRunView() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The middle of the “Test” tab: the numbers of each round, every test with its expected result and the assessed answer of each round, what each fix changes against the round before it, and the created agent with the definition of its first version folded. A round shows once a test started in it; a test not started in a running round is left out. A deleted agent leaves no run links and no link to its record.',
      },
    },
  },
});

/** The first version and its fix. */
export const WithFix = meta.story();

export const FirstRoundRunning = meta.story({
  args: { view: workingTestRun() },
});

export const DefinitionOpen = meta.story({
  play: press('section:last-of-type button[aria-expanded="false"]'),
  tags: ['!autodocs'],
});

export const AgentDeleted = meta.story({
  args: {
    view: testRunView({ agent: { ...deleted.agent!, deleted: true } }),
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
