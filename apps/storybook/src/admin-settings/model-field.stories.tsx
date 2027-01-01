import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { ModelField } from '@/features/admin/models/model-field';

const ROWS = [
  {
    model: 'anthropic/claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
    detail: null,
    unavailable: null,
  },
  {
    model: 'anthropic/claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    detail: null,
    unavailable: 'off',
  },
];

const meta = preview.meta({
  title: 'Blocks/Admin models/Model field',
  component: ModelField,
  args: {
    id: 'story-model',
    label: 'Chat model',
    value: ROWS[0]!.model,
    rows: ROWS,
    pinned: { label: 'Not chosen' },
    onChange: fn(),
    state: 'ready',
    error: undefined,
    disabled: false,
  },
  decorators: [
    (Story) => (
      <div className="max-w-160">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A model as a field of a form. The hint, the warning about the choice and the error stand under it, and all of them describe it for a screen reader. A warning does not block saving. The rules of the list itself stand with the model list.',
      },
    },
  },
});

export const Chosen = meta.story({
  args: { hint: 'The chat and the system agents run on it.' },
});

export const Open = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByLabelText('Chat model'));
  },
});

export const Warning = meta.story({
  args: {
    value: ROWS[1]!.model,
    warning: "The Claude Sonnet 4.5 model doesn't work now: it is off.",
  },
});

export const Invalid = meta.story({
  args: { value: null, error: 'Choose a model' },
});

export const Disabled = meta.story({ args: { disabled: true } });

export const Loading = meta.story({
  args: { state: 'loading', value: null, rows: [] },
});
