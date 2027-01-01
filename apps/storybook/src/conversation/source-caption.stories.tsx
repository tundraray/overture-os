import preview from '#.storybook/preview';

import { SourceCaption, TaskCaption } from '@ui/shared/source-caption';

const meta = preview.meta({
  title: 'Blocks/Answer content/Source caption',
  component: SourceCaption,
  args: { text: 'From the chat' },
  parameters: {
    docs: {
      description: {
        component:
          "The caption above a message or an answer the person did not write: it names the source. A person's own message never has one.",
      },
    },
  },
});

export const FromChat = meta.story();
export const Report = meta.story({ args: { text: 'Report' } });

export const FromTask = meta.story({
  render: () => (
    <TaskCaption title="Weekly review of errors" href="/tasks/t1" />
  ),
});

export const LongTaskWithoutLink = meta.story({
  render: () => (
    <TaskCaption
      title="A very long title of a task that does not fit in one line and wraps to the next one without being cut"
      href={null}
    />
  ),
  globals: { viewport: { value: 'mobile2' } },
});
