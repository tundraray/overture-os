import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import { Counter, FormChoice, ShimmerLabel } from '@ui/elements/form-parts';

const meta = preview.meta({
  title: 'Components/Forms/Form parts',
  parameters: {
    docs: {
      description: {
        component:
          '`Counter` shows the characters left under a limited field and, past the limit, how many are over; it describes the field and announces only the crossing of the limit, either way. `FormChoice` is a question the form cannot answer by itself: it takes focus and is announced as an alert. `ShimmerLabel` marks a label of work in progress.',
      },
    },
  },
});

export const CharactersLeft = meta.story({
  render: () => <Counter left={120} />,
});
export const OverTheLimit = meta.story({
  render: () => <Counter left={-14} />,
});

export const Choice = meta.story({
  render: () => (
    <div className="max-w-md">
      <FormChoice question="The record changed while you were editing. Keep your text or take the new one?">
        <Button size="sm">Keep mine</Button>
        <Button size="sm" variant="outline">
          Take the new one
        </Button>
      </FormChoice>
    </div>
  ),
});

export const Shimmer = meta.story({
  render: () => <ShimmerLabel>Checking the server…</ShimmerLabel>,
});
