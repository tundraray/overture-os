import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import {
  confirmation,
  deepAgentContent,
  fixtureId,
  recordSummary,
} from '@overture-os/contracts/testing';

import { DEEP_AGENT_NAME, recordDetail } from '@/test/fixtures';
import { BriefCard } from '@ui/features/chat/cards/decision/brief-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { LibraryRead } from '../environments';
import { text } from '../testing/play';

import { pending, refused, Stacked, taken } from './stack';

const TEXT = {
  deepAgent: DEEP_AGENT_NAME,
  question: 'Why did the payments fail on Tuesday evening?',
  boundaries: 'Only the logs and tickets of the checkout service since Monday.',
  result: 'The cause, the number of affected orders and what to fix first.',
};

const BRIEF = confirmation({
  agentId: 'root',
  decisionId: 'b1',
  kind: 'agents.brief',
  tool: 'start_deep_agent',
  server: null,
  args: TEXT,
  content: TEXT,
});

const SUMMARY = {
  id: fixtureId(40),
  kind: 'deep_agent',
  name: DEEP_AGENT_NAME,
} as const;

const meta = preview.meta({
  title: 'Blocks/Decision cards/Brief card',
  component: BriefCard,
  args: { confirmation: BRIEF, byChat: true, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked card={BriefCard} confirmation={asked} onDecide={onDecide} />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The chat prepared the brief of a deep agent: the question, the scope and the result, shown whole. "Run" starts it as it is, "Edit" turns the three texts into fields, "Reject" refuses. The user reads "Brief · name" in the title. "Run with edits" without a question is not sent: the question field gets the error, and typing clears it. "Edit" puts focus in the question; "Cancel" and Esc drop the edit and return focus to "Edit". A deep agent that learns says so before the start. A brief that cannot be read is shown as an action card.',
      },
    },
  },
});

export const Open = meta.story();

export const Editing = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: text('agents.decision.edit') }),
    );
  },
});

export const EmptyQuestion = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: text('agents.decision.edit') }),
    );

    await userEvent.clear(
      canvas.getByRole('textbox', { name: text('agents.brief.question') }),
    );

    await userEvent.click(
      canvas.getByRole('button', {
        name: text('agents.decision.launchEdited'),
      }),
    );
  },
});

export const Sending = meta.story({
  args: { onDecide: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.decision.launch'),
      }),
    );
  },
});

export const SendFailed = meta.story({
  args: { onDecide: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.decision.launch'),
      }),
    );
  },
});

/** A deep agent of the library that learns: its record under the title and the line about learning. */
export const LearningDeepAgent = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library', () =>
        HttpResponse.json([recordSummary(SUMMARY)]),
      ),
      http.get(`/api/library/${SUMMARY.id}`, () =>
        HttpResponse.json(
          recordDetail({
            ...SUMMARY,
            content: deepAgentContent({ selfLearning: true }),
          }),
        ),
      ),
    );
  },
  decorators: [
    (Story) => (
      <>
        <LibraryRead />
        <Story />
      </>
    ),
  ],
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
