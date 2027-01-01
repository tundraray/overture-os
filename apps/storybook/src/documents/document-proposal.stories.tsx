import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { apiError } from '@/test/api-error';
import { ProposalView } from '@ui/documents/document-proposal';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { PanelTab } from '../testing/panel-tab';

import { pressIn, proposed } from './harness';

/** The last button of the decision row, «Accept». */
const ACCEPT = 'section > div:last-child > div button:last-of-type';

const accept = ({ canvasElement }: { canvasElement: HTMLElement }) =>
  pressIn(canvasElement, ACCEPT);

const acceptAnswers = (answer: () => Response | Promise<Response>) =>
  http.post('/api/documents/:documentId/proposal/accept', answer);

const meta = preview.meta({
  title: 'Blocks/Documents/Document proposal',
  component: ProposalView,
  args: {
    document: proposed(),
    onBack: () => undefined,
    onDecided: () => undefined,
    onRefused: () => undefined,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <PanelTab>
          <Story />
        </PanelTab>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '520px' },
      description: {
        component: [
          'The view of an agent’s proposal, opened by “Review changes” in the block above the text. Every decision is about the proposal on screen: if the agent changed it meanwhile, nothing is applied and the new one is shown for a decision of its own, with the marks all kept again.',
          '',
          'With every place kept, “Accept” takes the proposal; after a save of the document it asks first which text stays. With a place dropped it saves the kept places as the person’s edit and the proposal goes with the same save. A proposal that is gone says so in place of the lines.',
          '',
          '**Focus.** The view takes focus on its heading; a proposal that is gone takes it on its message.',
        ].join('\n'),
      },
    },
  },
});

export const Proposed = meta.story();

export const SavedAfterTheProposal = meta.story({
  tags: ['!autodocs'],
  args: { document: proposed(true) },
  play: accept,
});

export const Deciding = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      acceptAnswers(async () => {
        await delay('infinite');
        return HttpResponse.json(proposed());
      }),
    );
  },
  play: accept,
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(acceptAnswers(() => new HttpResponse(null, { status: 500 })));
  },
  play: accept,
});

export const Gone = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      acceptAnswers(() =>
        apiError(404, 'PROPOSAL_NOT_FOUND', 'No proposal waits'),
      ),
    );
  },
  play: accept,
});
