import preview from '#.storybook/preview';

import { newRecordPath, recordPath } from '@overture-os/client';

import { WebShell } from '../environments';

import {
  inCompany,
  LETTER_SKILL,
  MARKET_AGENT,
  REPLY_AGENT,
  RETURNS_AGENT,
} from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Library',
  component: WebShell,
  args: { path: '/library' },
  parameters: pageParameters(
    'The agents, skills and apps of the company: find one to work with, look inside, change your own.',
  ),
  ...inCompany(),
});

export const List = meta.story();

export const OwnAgent = meta.story({
  args: { path: recordPath(RETURNS_AGENT.id) },
  tags: ['!autodocs'],
});

export const AgentOfColleague = meta.story({
  args: { path: recordPath(REPLY_AGENT.id) },
  tags: ['!autodocs'],
});

export const Skill = meta.story({
  args: { path: recordPath(LETTER_SKILL.id) },
  tags: ['!autodocs'],
});

export const AgentTeam = meta.story({
  args: { path: recordPath(MARKET_AGENT.id) },
  tags: ['!autodocs'],
});

export const NewAgent = meta.story({
  args: { path: newRecordPath('agent') },
  tags: ['!autodocs'],
});

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
