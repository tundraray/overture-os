import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { AppRecord } from '@ui/features/apps/app-read';
import { AppSendCard } from '@ui/features/apps/app-send-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { ANNA } from '../testing/people';
import { text } from '../testing/play';

import { pending, refused } from './stack';

const RECORD: AppRecord = {
  id: 'app-1',
  kind: 'app',
  name: 'Task board',
  description: '',
  version: 3,
  updatedAt: '2026-12-13T10:00:00.000Z',
  offerInChat: false,
  builtinKey: null,
  mine: false,
  author: ANNA,
  audience: { roles: [] },
  plugin: null,
  enabled: null,
  composition: null,
  missingRights: [],
  canEdit: false,
  canShare: false,
  canDelete: false,
  content: { program: '', functions: [], actions: [] },
  consented: true,
};

const MESSAGE = {
  message: 'Sort out the three overdue tasks and propose new dates.',
  context: '{"tasks":["TASK-12","TASK-18","TASK-31"]}',
  text: 'Sort out the three overdue tasks and propose new dates.',
};

const pendingSend = (message: typeof MESSAGE | { context: null }) => ({
  message: { ...MESSAGE, ...message },
  at: '2026-12-13T10:00:00.000Z',
  settle: () => undefined,
});

const meta = preview.meta({
  title: 'Blocks/Decision cards/App send card',
  component: AppSendCard,
  args: {
    record: RECORD,
    pending: pendingSend(MESSAGE),
    onConfirm: fn(() => Promise.resolve()),
    onDecline: fn(),
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="mx-auto max-w-2xl">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'A button of somebody else\'s app sends a message to the conversation, and the viewer reads the whole message and the context the app adds before anything goes. Both are shown whole: the user confirms what was read. Without added context the second pair is absent. There is no "Allow in this conversation". The card is stored nowhere: reloading or leaving removes it with nothing sent, and a new press replaces it.',
          '**Size.** At most 60 % of the screen of the app; the body between the head and the answers scrolls, and the answers stay in view.',
          '**Focus and announcements.** On appearing the card takes focus, and a screen reader reads its group name. A failed send is one `alert`, and the message stays on the card. After "Approve" or "Reject" the card fades; "Reject" sends nothing and returns focus to the button that was pressed, if it is on the screen.',
        ].join('\n\n'),
      },
    },
  },
});

export const Open = meta.story();

export const MessageOnly = meta.story({
  args: { pending: pendingSend({ context: null }) },
});

export const LongMessage = meta.story({
  args: {
    pending: pendingSend({
      ...MESSAGE,
      message:
        'Read the overdue task, its comments and the last change of the service it names. '.repeat(
          20,
        ),
    }),
  },
});

export const Sending = meta.story({
  args: { onConfirm: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('agents.decision.approve') }),
    );
  },
});

export const SendFailed = meta.story({
  args: { onConfirm: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('agents.decision.approve') }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
