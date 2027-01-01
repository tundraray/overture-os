import preview from '#.storybook/preview';
import { screen } from 'storybook/test';

import { Button } from '@ui/elements/button';
import { ScriptView, SkillScriptsView } from '@ui/features/library/script-view';
import { text } from '../testing/play';

import { LibraryParts, SCRIPTS, SKILL_CONTENT } from './data';

const meta = preview.meta({
  title: 'Blocks/Library/Script view',
  component: ScriptView,
  args: { script: SCRIPTS[0]!, actions: null },
  decorators: [
    (Story) => (
      <LibraryParts>
        <Story />
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'One script to read: name, class, description, who calls it, input and result, with the schemas and the code folded. The disclosure is a button with aria-expanded and focus stays on it. The script is an article named by its name.',
      },
    },
  },
});

export const Collapsed = meta.story();

export const Unfolded = meta.story({
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('library.scripts.showSchemas'),
      }),
    );
  },
});

export const WithActions = meta.story({
  args: {
    script: SCRIPTS[1]!,
    actions: (
      <Button variant="outline" size="sm">
        Edit
      </Button>
    ),
  },
});

export const InASkill = meta.story({
  render: () => <SkillScriptsView scripts={SKILL_CONTENT.scripts} />,
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  args: { script: SCRIPTS[1]! },
});
