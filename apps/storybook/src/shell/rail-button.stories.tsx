import preview from '#.storybook/preview';
import { fn, screen, userEvent } from 'storybook/test';

import { NavRail } from '@ui/features/shell/nav-rail';
import { InShell } from '../environments';
import { signedIn, uses } from '../handlers';
import { startingWith, text } from '../testing/play';

import { centre } from './data';

const meta = preview.meta({
  title: 'Blocks/App shell/Rail button',
  component: NavRail,
  args: { onMobilePick: fn() },
  decorators: [
    (Story) => (
      <InShell>
        <div className="flex h-[32rem] w-fit flex-col bg-sidebar">
          <Story />
        </div>
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `A 24 px button of the rail: an icon whose name is in the tooltip. The rail holds the assistant, the sections, "Admin panel" for those who have the right, "Notifications", "What's new" and the user menu.

- A section is a link, "What's new" and the avatar are buttons that open a window or a menu (\`aria-haspopup\`, \`aria-expanded\`). The sections stand in a \`nav\` named "Sections"; the current one has \`aria-current="page"\`.
- In the assistant's conversation the assistant's button is current, not "Chats".
- The tooltip shows after 300 ms under the pointer and at once on focus. Tab walks the rail top to bottom; Enter and Space press.
- The assistant's name, up to 40 characters, is not cut in the tooltip.
- A state is told by a shape and by the name ("{name}, new answer"), never by colour alone, and its change is not announced. The assistant shows no mark while it is working.
- The counter of notifications shows "99+" above 99 (read as "more than 99") and nothing at zero or while it loads. "What's new" with something unseen is named "What's new, new updates". Its name is "Notifications, need action: {count}".`,
      },
    },
  },
  ...uses(centre()),
});

export const Sections = meta.story();

export const AssistantWaits = meta.story({
  tags: ['!autodocs'],
  ...uses(centre({ assistant: 'waiting_for_you' })),
});

export const AssistantAnswered = meta.story({
  tags: ['!autodocs'],
  ...uses(centre({ assistant: 'new_answer' })),
});

export const AssistantFailed = meta.story({
  tags: ['!autodocs'],
  ...uses(centre({ assistant: 'failed' })),
});

export const Administrator = meta.story({
  tags: ['!autodocs'],
  ...uses(centre(), signedIn({ isAdmin: true })),
});

export const WithNews = meta.story({
  tags: ['!autodocs'],
  ...uses(centre(), signedIn({ createdAt: '2026-12-01T00:00:00.000Z' })),
});

export const Tooltip = meta.story({
  play: async () => {
    await userEvent.hover(
      await screen.findByRole('link', {
        name: startingWith(text('shell.sidebar.library')),
      }),
    );
  },
});
