import preview from '#.storybook/preview';

import { DocumentsListBody } from '@ui/documents/conversation-documents';
import { ownerDocument } from '../testing/documents';
import { PanelTab } from '../testing/panel-tab';
import { BORIS } from '../testing/people';

const LISTED = [
  ownerDocument(),
  ownerDocument({
    id: 8,
    title: 'Plan of the fixes',
    description: 'Who does what before the next release',
    writing: true,
    updatedAt: '2026-12-21T10:02:00.000Z',
  }),
  ownerDocument({
    id: 9,
    title:
      'Notes of the call with the payment provider about the limits and the timeouts',
    description:
      'What the provider promised, what stays on our side and the dates of both',
    writer: null,
    person: BORIS.name,
  }),
];

const resource = {
  status: 'ready',
  data: { documents: LISTED },
  error: undefined,
  reload: () => undefined,
} as const;

const meta = preview.meta({
  title: 'Blocks/Documents/Conversation documents',
  component: DocumentsListBody,
  args: { documents: resource, onOpen: () => undefined },
  decorators: [
    (Story) => (
      <PanelTab>
        <Story />
      </PanelTab>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '320px' },
      description: {
        component:
          'The tab “Documents” of a conversation: the documents of every run, newest first. Each row is one button that opens the document in its own tab. A row of a document an agent is writing says “Writing”, which is not announced.',
      },
    },
  },
});

export const Listed = meta.story();

export const Loading = meta.story({
  args: { documents: { ...resource, status: 'loading', data: undefined } },
});

export const Failed = meta.story({
  args: {
    documents: {
      ...resource,
      status: 'error',
      data: undefined,
      error: new Error('no answer'),
    },
  },
});

export const Empty = meta.story({
  args: { documents: { ...resource, data: { documents: [] } } },
});
