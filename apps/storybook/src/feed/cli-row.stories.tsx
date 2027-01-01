import preview from '#.storybook/preview';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { Step, toolCall, turnOf } from '../testing/turns';

import { cliView, onComputer } from './cli';

const call = (
  callId: string,
  tool: string,
  args: unknown,
  text: string | null = 'Done',
): Step => [toolCall(callId, tool, args), { text }];

const CALLS: Step[] = [
  call(
    'c1',
    'cli_command',
    { command: 'pnpm test --filter checkout', reason: 'Check the fix' },
    '12 tests passed',
  ),
  call('c2', 'cli_read', { path: 'src/checkout/timeout.ts' }),
  call('c3', 'cli_search', { query: 'TIMEOUT_MS', path: 'src' }),
  call('c4', 'cli_web', { query: 'payment gateway status' }),
  call('c5', 'cli_edit', {
    files: [{ path: 'src/checkout/timeout.ts', change: 'update' }],
  }),
  call('c6', 'cli_tasks', {
    items: [
      { text: 'Read the timeout', status: 'done' },
      { text: 'Raise the limit', status: 'running' },
      { text: 'Run the tests', status: 'pending' },
    ],
  }),
  call('c7', 'cli_mcp', {
    server: 'tracker',
    tool: 'create_issue',
    args: '{"title":"Checkout timeout"}',
  }),
  call('c8', 'cli_plan', { text: '# Raise the checkout timeout' }),
  call('c9', 'cli_question', {
    questions: {
      steps: [
        {
          kind: 'choice',
          id: 'limit',
          header: 'Limit',
          question: 'Which limit should the checkout wait for?',
          options: [{ label: '45 seconds' }, { label: '60 seconds' }],
        },
      ],
    },
    waits: false,
  }),
  call('c10', 'cli_agent', { task: 'Find where the timeout is set' }),
  call('c11', 'cli_notice', {
    kind: 'model_replaced',
    selected: 'large',
    actual: 'small',
  }),
  call('c12', 'cli_other', { title: 'Hook', data: '{"name":"format"}' }),
];

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI row',
  component: Conversation,
  args: { threadId: 't1' },
  decorators: [onComputer()],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A call of the user’s own CLI in the shared call row: a command, a file, a search, the web, an edit, its task list, an MCP tool, a plan, a question, a sub-agent and a notice.',
      },
    },
  },
  ...reads(cliView(turnOf(CALLS))),
  play: press('[data-slot="chain-trigger"]'),
});

export const Kinds = meta.story();

export const Command = meta.story({
  tags: ['!autodocs'],
  ...reads(cliView(turnOf([CALLS[0]!]))),
  play: press('[data-slot="tool-fallback-trigger"]'),
});
