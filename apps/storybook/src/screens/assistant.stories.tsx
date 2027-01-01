import preview from '#.storybook/preview';

import { threadPath } from '@overture-os/contracts';

import { WebShell } from '../environments';
import { openOverview } from '../testing/conversation-list';

import { assistantDay, CHART_ACTIVITY } from './conversations';
import { ASSISTANT, inCompany, inCompanyAfter } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Assistant',
  component: WebShell,
  args: { path: threadPath(ASSISTANT.threadId) },
  parameters: pageParameters(
    'One conversation that never ends: the personal assistant follows the other chats, carries small things through and says what needs the user.',
  ),
  ...inCompany(...assistantDay),
});

export const Day = meta.story();

export const PanelOverview = meta.story({
  tags: ['!autodocs'],
  ...inCompanyAfter(() => openOverview(ASSISTANT.threadId), ...assistantDay),
});

export const PanelActivities = meta.story({
  args: { tab: { kind: 'activity', activityId: null } },
  tags: ['!autodocs'],
});

export const PanelActivity = meta.story({
  args: { tab: { kind: 'activity', activityId: CHART_ACTIVITY.id } },
  tags: ['!autodocs'],
});

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
