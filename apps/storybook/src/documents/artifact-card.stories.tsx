import preview from '#.storybook/preview';

import type { DocumentSummary } from '@overture-os/contracts';

import { DocumentCard } from '@ui/documents/conversation-documents';
import { ArrivingMarkdown } from '@ui/features/chat/content/document-markdown';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { TEXT } from '../testing/documents';

const SAVED = {
  documentId: 7,
  title: 'Review of the payment incidents',
  inherited: false,
};

const READ: DocumentSummary = {
  id: 7,
  title: SAVED.title,
  description: 'Five incidents of the week and their causes',
  report: false,
  version: 3,
  writer: 'Chat',
  person: null,
  chars: 1840,
  writing: false,
  updatedAt: '2026-12-20T14:36:00.000Z',
  proposal: null,
};

const meta = preview.meta({
  title: 'Blocks/Chat cards/Artifact card',
  component: DocumentCard,
  args: {
    data: SAVED,
    read: READ,
    gone: false,
    added: null,
    onOpen: () => undefined,
    renderArriving: (text) => <ArrivingMarkdown text={text} />,
  },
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
        component: [
          'A notepad document an agent made, as a card in the feed. The whole card opens the document in a tab of the side panel; everything done with a document is done there. Every card of one document opens the same tab.',
          '',
          '**Where.** In the text of a turn, on the place of the call that created the document; in the subagent block, for a document a report names; on the place of the report itself while the launch of its agent is not loaded in the feed. A report of an agent is a handoff, other results are compact cards, files are conversation files — not this card.',
          '',
          '**While it is written.** The card of the first part does not open: there is no document yet. During a later part a press opens the tab with what is already written. The state is told by the icon and the words, never by colour alone.',
          '',
          '**Text.** The title and the line carry no markup, links or line breaks. The count of characters is a whole phrase with all plural forms.',
          '',
          '**Keyboard and focus.** The card is one button named “Open «{title}” in the panel”, described by its line. Enter or Space open the tab and focus goes to the chosen tab. A card that does not open (deleted, or left in the conversation it was inherited from) is a group named by the title and takes no focus.',
          '',
          '**Announcements.** “Writing…”, the count and a change of the line are not announced. The arriving text is hidden from a screen reader: the whole text is read in the tab. The tab announces that a proposal came.',
        ].join('\n'),
      },
    },
  },
});

export const Written = meta.story();

export const Writing = meta.story({
  args: { added: ' And the alert fired twelve minutes late.' },
});

export const FirstPartArriving = meta.story({
  args: {
    data: { documentId: null, title: SAVED.title, text: TEXT },
    read: null,
  },
});

export const ProposalWaits = meta.story({
  args: {
    read: {
      ...READ,
      proposal: {
        writer: 'Chat',
        at: '2026-12-20T14:32:00.000Z',
        afterSave: false,
      },
    },
  },
});

export const NotReadYet = meta.story({ args: { read: null } });

export const Deleted = meta.story({ args: { read: null, gone: true } });

export const FromAnotherConversation = meta.story({
  args: { data: { ...SAVED, inherited: true }, read: null },
});

export const LongTitle = meta.story({
  args: {
    read: {
      ...READ,
      title:
        'Review of the payment incidents of the third week of December, with the causes and the fixes',
    },
  },
});

export const Narrow = meta.story({
  args: LongTitle.input.args,
  globals: { viewport: { value: 'mobile2' } },
});
