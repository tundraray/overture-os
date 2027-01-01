import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { Conversation } from '../environments';
import { reads } from '../handlers';
import { toolCall, turnOf } from '../testing/turns';

const PAGE = `<!doctype html><body style="margin:0;padding:12px;font:13px system-ui">
<h3>Incident map</h3><p>gateway → checkout → payments</p></body>`;

const VIEW = conversationView({
  entries: turnOf([
    [
      toolCall(
        'c1',
        'incident_map',
        { day: '2026-12-20' },
        { server: 'grafana', toolTitle: 'Incident map' },
      ),
      { resourceUri: 'ui://grafana/incident-map' },
    ],
  ]),
});

const answers = (resolver: Parameters<typeof http.post>[1]) =>
  reads(VIEW, http.post('/api/agents/:agentId/mcp-apps', resolver));

const meta = preview.meta({
  title: 'Blocks/Answer content/MCP app frame',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'An MCP server’s own interface in the feed (a map, a table, a chart), on the place of the call whose result it shows. “Open in panel” opens the same widget on the whole tab; the two are independent copies, and a second press selects the tab already open. It is a view, not a waiting card: the widget cannot change data, the agent does that through a decision card. The page itself loads from the frame’s outside domain, so without a network only the card, the loading and the errors show.',
          '',
          '**Text.** The widget’s title and the server’s name are shown as the server gave them, never translated. Every showing asks for the page again, so rights are checked at that moment. A change of theme or mode repaints the page without loading it again.',
          '',
          '**What the widget can ask.** A link leads to the address confirmation. A message it offers is put in the message field (after the typed text, on a new line) with focus at the end, and is never sent by itself. A change of data is refused with a line under the card, which leaves after the next successful call.',
          '',
          '**Keyboard and focus.** Tab goes to the header button, then into the page (or to the frame itself so the arrows scroll it) and on to the next element of the feed, with no trap. After “Open in panel” focus is on the chosen tab.',
          '',
          '**Announced.** The card is a `group` “Widget «{title}» of server {server}”, the frame has the same name. Loading is a `status`, once; a failed load, no access, the refusal and a text put in the field are announced politely.',
        ].join('\n'),
      },
    },
  },
  ...answers(() =>
    HttpResponse.json({
      uri: 'ui://grafana/incident-map',
      mimeType: 'text/html;profile=mcp-app',
      html: PAGE,
    }),
  ),
});

export const Shown = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...answers(() => delay('infinite')),
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...answers(() => apiError(500, 'INTERNAL', 'The server did not answer')),
});

export const NoAccess = meta.story({
  tags: ['!autodocs'],
  ...answers(() =>
    apiError(403, 'MCP_APP_REFUSED', 'No access', { reason: 'no_access' }),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
