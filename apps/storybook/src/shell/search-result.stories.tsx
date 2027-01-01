import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { conversationMatch } from '@overture-os/contracts/testing';

import { SearchResult } from '@ui/shared/search-result';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';
import { hoursAgo } from '../testing/hours-ago';
import { PROJECTS } from '../tracker/data';

const NOW = new Date();

const SNIPPET = {
  text: '…the gateway answered: timeout payment-service after 30 s, retrying the request…',
  marks: [{ start: 31, end: 46 }],
};

const inMessage = conversationMatch({
  threadId: 't1',
  title: 'Payment failures',
  at: hoursAgo(50),
  snippet: SNIPPET,
});

const meta = preview.meta({
  title: 'Blocks/Chat list/Search result',
  component: SearchResult,
  args: {
    match: inMessage,
    opened: false,
    now: NOW,
    link: <a href="#match" />,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <ul aria-label="Matches" className="w-72 bg-sidebar p-2">
          <Story />
        </ul>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `One match of the search over conversations, in the sidebar and in the command palette. It leads to the place where the text was found.

- The line "where found" says: in a message, in a tool's result, or in an agent; a match in the title has neither it nor a snippet. A title found far in starts with "…" at a word boundary.
- Titles, project, agent and tool names and the snippet are shown as they are and not translated. A found word is a \`mark\` with a heavier weight, without a background.
- A link in a list named "Matches". Its name is "{title}, {where}, {date}: {snippet}", with the whole title, ", archived" and the project.
- ↑ and ↓ walk the matches, Home and End go to the first and last, ↑ on the first returns to the field. The last opened match has \`aria-current="true"\`.
- Opening it moves focus to the found place, which is marked until another match is opened or the screen is left. The feed aligns to the place again while messages take their height, and stops at the user's first scroll, touch, click or key. On a narrow screen the drawer closes.`,
      },
    },
  },
});

export const InAMessage = meta.story();

export const InTheTitle = meta.story({
  args: {
    match: conversationMatch({
      threadId: 't2',
      title: 'Weekly summary of the errors of the payment service',
      place: 'title',
      seq: null,
      titleMarks: [{ start: 34, end: 41 }],
      snippet: null,
    }),
  },
});

export const AtAnAgentInAToolResult = meta.story({
  args: {
    match: conversationMatch({
      threadId: 't3',
      title: 'Incident of the night shift',
      place: 'tool_result',
      tool: 'search_logs',
      callId: 'c1',
      agent: { agentId: 'a1', name: 'Log analysis' },
      snippet: SNIPPET,
    }),
  },
});

export const InAProject = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/projects', () => HttpResponse.json({ projects: PROJECTS })),
  ),
  args: {
    match: conversationMatch({
      threadId: 't5',
      title: 'Timeouts of the gateway',
      at: hoursAgo(3),
      projectId: PROJECTS[0]!.id,
      snippet: SNIPPET,
    }),
  },
});

export const Opened = meta.story({ args: { opened: true } });

export const Archived = meta.story({
  args: {
    match: conversationMatch({
      threadId: 't4',
      title: 'Reconciliation of the accounts',
      archivedAt: hoursAgo(100),
      snippet: SNIPPET,
    }),
  },
});
