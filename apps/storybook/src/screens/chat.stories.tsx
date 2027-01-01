import preview from '#.storybook/preview';
import { screen, userEvent } from 'storybook/test';

import { threadPath } from '@overture-os/contracts';

import { WebShell } from '../environments';
import { openOverview } from '../testing/conversation-list';
import { find } from '../testing/play';

import {
  countAsks,
  DRAWINGS_TAB,
  drawingsAgentHandler,
  forecastAtWork,
  letterWaits,
  returnsExplained,
  returnsFirstAnswer,
  returnsTalk,
} from './conversations';
import {
  CHART_FILE,
  COUNT_CHAT,
  FORECAST_CHAT,
  inCompany,
  inCompanyAfter,
  RETURNS_CHAT,
  REVIEW,
  SUPPLIER_CHAT,
} from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Chat',
  component: WebShell,
  args: { path: '/' },
  parameters: pageParameters(
    'The working place of the product: the user asks in plain words, sees what the agent does and decides what leaves the company.',
  ),
  ...inCompany(),
});

export const NewChat = meta.story();

export const FirstAnswer = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...returnsFirstAnswer),
});

export const StepsOpened = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...returnsFirstAnswer),
  play: async () => {
    const steps = await find('[data-slot="chain-trigger"]');
    await userEvent.click(steps);
    steps.scrollIntoView({ block: 'center' });
  },
});

export const CauseFound = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...returnsExplained),
  play: async () => {
    await find(`img[src*="${CHART_FILE.id}"]`);

    screen
      .getByText('Yes, check the frame. And see what people write to support.')
      .scrollIntoView();
  },
});

export const LongConversation = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...returnsTalk),
});

export const AgentAtWork = meta.story({
  args: { path: threadPath(FORECAST_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...forecastAtWork),
});

export const WaitingForApproval = meta.story({
  args: { path: threadPath(SUPPLIER_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...letterWaits),
});

export const WaitingForAnswer = meta.story({
  args: { path: threadPath(COUNT_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompany(...countAsks),
});

export const PanelOverview = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id) },
  tags: ['!autodocs'],
  ...inCompanyAfter(() => openOverview(RETURNS_CHAT.id), ...returnsTalk),
});

export const PanelDocument = meta.story({
  args: {
    path: threadPath(RETURNS_CHAT.id),
    tab: { kind: 'document', documentId: REVIEW.id, name: REVIEW.title },
  },
  tags: ['!autodocs'],
  ...inCompany(...returnsTalk),
});

export const PanelSubAgent = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id), tab: DRAWINGS_TAB },
  tags: ['!autodocs'],
  ...inCompany(drawingsAgentHandler, ...returnsTalk),
});

export const Narrow = meta.story({
  args: { path: threadPath(RETURNS_CHAT.id) },
  tags: ['!autodocs'],
  globals: NARROW,
  ...inCompany(...returnsTalk),
});
