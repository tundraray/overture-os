import preview from '#.storybook/preview';

import { itemsOf } from '@ui/features/training/training-items';
import { VersionChanges } from '@ui/features/training/version-changes';
import { VersionComparison } from '@ui/features/training/version-comparison';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { firstTestCheck, trainingView } from './data';

const VIEW = trainingView();
const [FIRST, WORSE, BEST] = itemsOf(VIEW.checks);
const NEW_AGENT = firstTestCheck();

const meta = preview.meta({
  title: 'Blocks/Training/Version comparison',
  component: VersionComparison,
  args: { view: VIEW, item: BEST!, kind: 'task' },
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
          'A checked version against the version it was compared with: the criteria met with everything that was not, the scores by dimension and the spend.',
          '',
          '- Which way is better is the server’s word. A gain and a loss differ by the mark, by the words read out and by colour.',
          '- The entries under the criteria go by task: a run without an answer, a failed assessment, then the criteria and the critical errors.',
          '- A new agent’s first version has nothing to stand against: one value per line.',
          '- `VersionChanges` under it holds the hypothesis and what differs in the texts of the two versions.',
        ].join('\n'),
      },
    },
  },
});

export const Better = meta.story();

export const Worse = meta.story({
  tags: ['!autodocs'],
  args: { item: WORSE! },
});

export const RunWithoutAnswer = meta.story({
  tags: ['!autodocs'],
  args: { item: FIRST! },
});

export const Active = meta.story({
  tags: ['!autodocs'],
  args: { view: trainingView({ activeVersion: 6 }) },
});

export const NothingToCompareWith = meta.story({
  tags: ['!autodocs'],
  args: {
    view: NEW_AGENT,
    item: itemsOf(NEW_AGENT.checks)[0]!,
    kind: 'test',
  },
});

export const Changes = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <div className="flex flex-col gap-4">
      <VersionChanges
        compared={VIEW.versions[0]!}
        version={VIEW.versions[3]!}
      />
    </div>
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
