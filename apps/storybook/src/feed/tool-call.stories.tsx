import preview from '#.storybook/preview';

import {
  agentContent,
  backgroundScript,
  confirmation,
  conversationView,
  fixtureId,
  recordConfirmation,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import {
  chatOf,
  IMAGE,
  imageContent,
  REPORT,
  Step,
  toolCall,
  turnOf,
} from '../testing/turns';

const mcp = (callId: string, tool: string, args: unknown = {}) =>
  toolCall(callId, tool, args, { server: 'backoffice' });

const SEARCH = toolCall(
  'c1',
  'search',
  { query: 'level:error service:checkout', limit: 50, fields: ['time', 'msg'] },
  { server: 'logs', toolTitle: 'Search the logs' },
);

const OUTCOMES: Step[] = [
  [mcp('c1', 'find_order'), {}],
  [mcp('c2', 'list_refunds'), { outcome: 'empty', text: null }],
  [mcp('c3', 'create_ticket'), { outcome: 'tool_error', text: null }],
  [mcp('c4', 'get_balance'), { outcome: 'transport_failure', text: null }],
  [
    mcp('c5', 'delete_order'),
    { outcome: 'refused', refusalReason: 'no_access', text: null },
  ],
  [mcp('c6', 'list_accounts'), { outcome: 'auth_required', text: null }],
  [mcp('c7', 'close_ticket'), { outcome: 'rejected', text: null }],
  [mcp('c8', 'export_orders'), { outcome: 'interrupted', text: null }],
  [mcp('c9', 'send_refund'), { outcome: 'unknown', text: null }],
  [mcp('c10', 'update_limit'), { outcome: 'recorded', text: null }],
  [toolCall('c11', 'propose_steps', { steps: ['Read the logs'] }), {}],
  [toolCall('c12', 'connect_server', { server: 'backoffice' }), {}],
];

const answered = (steps: Step[]) =>
  reads(conversationView({ entries: turnOf(steps) }));

const openChain = press('[data-slot="chain-trigger"]');
const openRow = press('[data-slot="tool-fallback-trigger"]');

/** Opens the row and then its raw arguments or its script. */
const openDisclosure = press(
  '[data-slot="tool-fallback-trigger"]',
  '[data-slot="tool-fallback-content"] button[aria-expanded]',
);

const meta = preview.meta({
  title: 'Blocks/Agent steps/Tool call',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `One call of the agent in one row: the tool, its technical name and server, the outcome and the time. One row for every kind of call: an MCP tool, a built-in tool, a code run, an agent's script, a library record, a server connection, a call of a training trial, a plugin action, a CLI action or sub-agent and a procedure.

**Text.** The outcome is a short word, not the server's error: the error text is never shown. An unknown outcome adds that the action may have run, so check before repeating it. Technical names, argument keys and values are not translated; a truncated value is full in a tooltip.

**Keyboard.** The header is a button (\`aria-expanded\`); Enter and Space open it. Tab goes through the header, source chips, the picture, “Show script”, “Show as JSON”, then “Use in chat” and “Open”. The script and JSON buttons say what they do in their visible names and keep the focus. A block takes focus only when it scrolls, and the arrows scroll it; a result taller than 320px scrolls. An opened row is not remembered after a reload.

**Announcements.** The header's name is “{tool}: {outcome}, {time}”; a code run reads “Run code: {description}, …”. Arguments and result are named regions, argument rows are terms and values, line numbers of a script are hidden from a screen reader. A change of outcome is not announced; a request for confirmation is announced by the screen. The outcome differs by the shape of its icon and its text, never by colour alone.`,
      },
    },
  },
  ...answered([
    [
      SEARCH,
      {
        text: '{"total": 42, "first": "gateway timeout after 30000 ms"}',
        sources: [
          {
            number: 1,
            title: 'Checkout logs',
            url: 'https://example.com/logs/checkout',
          },
        ],
      },
    ],
  ]),
});

/** A turn of one call: its row stands alone and is closed. */
export const Closed = meta.story();

/** Sources, arguments by rows and the result. */
export const Open = meta.story({
  tags: ['!autodocs'],
  play: openRow,
});

export const RawArguments = meta.story({
  tags: ['!autodocs'],
  play: openDisclosure,
});

/** Every finished outcome of a call. */
export const Outcomes = meta.story({
  tags: ['!autodocs'],
  ...answered(OUTCOMES),
  play: openChain,
});

export const Running = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      entries: turnOf([[{ ...SEARCH, state: 'sending' }, null]], {
        answer: null,
      }),
    }),
  ),
});

/** The call stands below the chain while it waits for the user. */
export const WaitingForConfirmation = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'awaiting_confirmation' }),
      entries: turnOf(
        [
          [
            {
              ...mcp('c1', 'create_ticket', { title: 'Checkout timeout' }),
              state: 'awaiting_confirmation',
            },
            null,
          ],
        ],
        { answer: null },
      ),
      decisions: [
        confirmation({ decisionId: 'd1', agentId: 'root', callId: 'c1' }),
      ],
    }),
  ),
});

/** The request was cancelled by a stop. */
export const NoAnswer = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf([[mcp('c1', 'create_ticket'), null]]),
      decisions: [
        confirmation({
          decisionId: 'd1',
          agentId: 'root',
          callId: 'c1',
          status: 'cancelled',
          resolution: null,
        }),
      ],
    }),
  ),
});

/** A script that goes on after its turn. */
export const Background = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf([
        [
          toolCall('c1', 'run_code', {
            description: 'Counting 5xx errors by service',
            class: 'read',
            script: 'return await count();',
          }),
          {},
        ],
      ]),
      scripts: [backgroundScript({ callId: 'c1' })],
    }),
  ),
});

export const CodeRun = meta.story({
  tags: ['!autodocs'],
  ...answered([
    [
      toolCall('c1', 'run_code', {
        description: 'Counting 5xx errors by service',
        class: 'read',
        script: `const rows = await tools.logs.search({ query: 'status:5*' });

const byService = Map.groupBy(rows, (row) => row.service);

return [...byService].map(([service, list]) => [service, list.length]);`,
      }),
      { text: '[["checkout", 118], ["gateway", 0]]' },
    ],
  ]),
  play: openDisclosure,
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  ...answered([OUTCOMES[4]!]),
  play: openRow,
});

/** The row points to where the user connects the server. */
export const SignInNeeded = meta.story({
  tags: ['!autodocs'],
  ...answered([OUTCOMES[5]!]),
  play: openRow,
});

export const Unknown = meta.story({
  tags: ['!autodocs'],
  ...answered([OUTCOMES[8]!]),
  play: openRow,
});

export const PictureResult = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf([[mcp('c1', 'render_chart'), { file: IMAGE }]]),
    }),
    imageContent,
  ),
  play: openRow,
});

/** A long result scrolls inside the row; long names are cut. */
export const LongText = meta.story({
  tags: ['!autodocs'],
  ...answered([
    [
      toolCall(
        'c1',
        'search_orders_by_customer_and_payment_status_with_archive',
        {
          query:
            'customer:"Northern Trade and Logistics Company" AND status:(declined OR pending) AND created:[2026-10-01 TO 2026-10-28]',
        },
        { server: 'backoffice' },
      ),
      {
        file: REPORT,
        text: Array.from(
          { length: 40 },
          (_, index) => `order ${index + 1}: declined, gateway timeout`,
        ).join('\n'),
      },
    ],
  ]),
  play: openRow,
});

/** An approved change of a library record offers to use or open it. */
export const SavedRecord = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf([
        [toolCall('c1', 'create_record', { name: 'Triage' }), {}],
      ]),
      decisions: [
        recordConfirmation(
          {
            action: 'create',
            recordId: fixtureId(7),
            kind: 'agent',
            system: false,
            next: {
              name: 'Triage',
              description: 'Sorts incidents',
              content: agentContent(),
            },
            previous: null,
          },
          {
            decisionId: 'd1',
            callId: 'c1',
            status: 'resolved',
            resolution: { approve: true, args: { name: 'Triage' } },
          },
        ),
      ],
    }),
  ),
  play: openRow,
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  ...answered(OUTCOMES),
  play: openChain,
});
