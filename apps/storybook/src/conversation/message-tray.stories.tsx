import preview from '#.storybook/preview';

import {
  entryText,
  MessageTray,
  useTrayDisclosure,
} from '@ui/elements/message-tray';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Message tray',
  parameters: {
    docs: {
      description: {
        component:
          'The frame of messages that wait above the field: the queue and the delayed messages. A folded tray is a button with `aria-expanded` over the rows.',
      },
    },
  },
});

function Tray({ folded }: { folded: boolean }) {
  const disclosure = useTrayDisclosure(folded);

  return (
    <MessageTray
      {...disclosure}
      heading="Queued · 2"
      aria-label="Queued messages"
      data-slot="story-tray"
    >
      {() => (
        <ul className="flex flex-col gap-1 text-ui">
          <li className="truncate">Then compare it with the last release</li>
          <li className="truncate">
            {entryText({ text: '', files: 2 }, '2 files')}
          </li>
        </ul>
      )}
    </MessageTray>
  );
}

export const Unfolded = meta.story({ render: () => <Tray folded={false} /> });
export const Folded = meta.story({ render: () => <Tray folded /> });
