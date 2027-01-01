import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { RECORD_NOT_FOUND } from '@/test/fixtures';
import { RecordPage } from '@ui/features/library/record-page';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { choicesHandler } from '../testing/library-choices';
import { BORIS } from '../testing/people';

import {
  AGENT,
  at,
  DEEP_AGENT,
  detailOf,
  libraryHandler,
  PLUGIN_AGENT,
  recordHandlers,
  recordReads,
  SHARED_AGENT,
  SKILL,
  SYSTEM_AGENT,
} from './data';

const OTHERS_SKILL = {
  ...SKILL,
  id: fixtureId(50),
  mine: false,
  author: BORIS,
  canEdit: false,
  canShare: false,
  canDelete: false,
};

const OTHERS_DEEP_AGENT = {
  ...DEEP_AGENT,
  id: fixtureId(51),
  mine: false,
  author: BORIS,
  offerInChat: true,
  canEdit: false,
  canShare: false,
  canDelete: false,
};

const meta = preview.meta({
  title: 'Blocks/Library/Record page',
  component: RecordPage,
  args: { id: AGENT.id },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'The page of one record, /library/{id}, and the empty editors /library/new/agent and /library/new/skill. What opens depends on the viewer: one’s own agent or skill is the editor, one’s own deep agent is its card, a plugin has its own page, any other record is read only.',
          'Read only: "Use in chat" and "Copy to yourself", no sharing, deletion or fields; an administrator also gets "Open in panel" on a company record. A colleague’s record carries the recipient’s note above its definition. A record that is foreign, closed, deleted or missing is one "not found" screen which names nothing of it.',
          'The record is read on every entry. The heading is h1 with the name, and focus lands on it.',
        ].join('\n\n'),
      },
    },
  },
});

export const OwnAgent = meta.story({
  render: at(detailOf(AGENT)),
  ...recordReads(detailOf(AGENT)),
});

export const OwnSkill = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(SKILL)),
  ...recordReads(detailOf(SKILL)),
});

export const OwnDeepAgent = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(DEEP_AGENT)),
  ...recordReads(detailOf(DEEP_AGENT)),
});

export const OpenToYouAgent = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(SHARED_AGENT)),
  ...recordReads(detailOf(SHARED_AGENT)),
});

export const OpenToYouSkill = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(OTHERS_SKILL)),
  ...recordReads(detailOf(OTHERS_SKILL)),
});

export const OpenToYouDeepAgent = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(OTHERS_DEEP_AGENT)),
  ...recordReads(detailOf(OTHERS_DEEP_AGENT)),
});

export const FromAPlugin = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(PLUGIN_AGENT)),
  ...recordReads(detailOf(PLUGIN_AGENT)),
});

export const SystemRecordForAnAdministrator = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={`/library/${SYSTEM_AGENT.id}`} />,
  beforeEach: ({ msw }) => {
    msw.use(
      signedIn({ isAdmin: true }),
      ...recordHandlers(detailOf(SYSTEM_AGENT)),
    );
  },
});

export const NewAgent = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path="/library/new/agent" />,
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler(), choicesHandler);
  },
});

export const NewSkill = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path="/library/new/skill" />,
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler(), choicesHandler);
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={`/library/${AGENT.id}`} />,
  beforeEach: ({ msw }) => {
    msw.use(
      libraryHandler(),
      http.get(`/api/library/${AGENT.id}`, async () => {
        await delay('infinite');
        return HttpResponse.json(detailOf(AGENT));
      }),
    );
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={`/library/${AGENT.id}`} />,
  beforeEach: ({ msw }) => {
    msw.use(
      libraryHandler(),
      http.get(`/api/library/${AGENT.id}`, () =>
        HttpResponse.json(RECORD_NOT_FOUND, { status: 404 }),
      ),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={`/library/${AGENT.id}`} />,
  beforeEach: ({ msw }) => {
    msw.use(
      libraryHandler(),
      http.get(`/api/library/${AGENT.id}`, () =>
        apiError(500, 'INTERNAL', 'Database is unavailable'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: at(detailOf(SHARED_AGENT)),
  ...recordReads(detailOf(SHARED_AGENT)),
});
