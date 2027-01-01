import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { deepAgentContent } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { text } from '../testing/play';

import {
  button,
  DEEP_AGENT,
  detailOf,
  recordHandlers,
  recordReads,
} from './data';

const SAVED = detailOf(DEEP_AGENT);

const meta = preview.meta({
  title: 'Blocks/Library/Deep agent card',
  render: () => <WebShell path={`/library/${DEEP_AGENT.id}`} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The page of one’s own deep agent: read only, without fields or "Save", since the chat changes it ("Refine in chat"). "Self-learning", the list of skills and the scripts are the exceptions and save at once, each as a new version. A default agent has no self-learning switch. While a script’s form or the skills dialog is open, a record read again does not replace what is being edited.',
      },
    },
  },
  ...recordReads(SAVED),
});

export const Card = meta.story();

export const SkillsDialog = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(await button(text('library.skillFields.change')));
  },
});

export const SkillsRefused = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    SAVED,
    http.put(`/api/library/${DEEP_AGENT.id}`, () =>
      apiError(500, 'INTERNAL', 'Database is unavailable'),
    ),
  ),
  play: async ({ userEvent }) => {
    await userEvent.click(await button(text('library.skillFields.change')));
    await userEvent.click(await button(text('library.card.save')));
  },
});

export const WithoutScripts = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    detailOf(DEEP_AGENT, {
      content: deepAgentContent({ servers: ['docs'], scripts: [] }),
    }),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  beforeEach: ({ msw }) => {
    msw.use(
      ...recordHandlers(SAVED),
      http.get('/api/library/:id/training', () =>
        HttpResponse.json({
          canTrain: false,
          selfLearning: false,
          capUsd: 2,
          attemptLimit: 3,
          running: null,
          lastFinished: null,
        }),
      ),
    );
  },
});
