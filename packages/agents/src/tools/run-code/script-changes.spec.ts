import type { CodeCallOfRun } from '@overture-os/db';

import type { McpSessionTool } from '../tool-registry';

import { ScriptChanges } from './script-changes';

const call = (
  outcome: string | null,
  args: unknown,
  overrides: Partial<CodeCallOfRun> = {},
): CodeCallOfRun => ({
  tool: 'cancel_order',
  server: 'shop',
  args,
  outcome,
  refusalReason: null,
  ...overrides,
});

/** The text the model reads after a run with these calls; the server lists `find_order` as a reading tool. */
const after = (calls: readonly CodeCallOfRun[], text = 'done') =>
  new ScriptChanges(
    { ofRun: async () => [...calls] },
    {
      declaredMcpTools: async () => [
        {
          name: 'mcp__shop__find_order',
          mcp: { readOnly: true },
        } as McpSessionTool,
      ],
    },
    (value) => value.replaceAll('s3cret', '[redacted]'),
  ).after(text, { taskId: 'agent-1', callId: 'run-1' });

// Red if the model is not told of a change whose outcome is not known or that was refused,
// reads a secret in it, or gets a list after a script that changed nothing.
describe('the result of a script lists the external changes it made', () => {
  it.each<[string, readonly CodeCallOfRun[], string]>([
    [
      'each change with its outcome, an open call counts as unknown',
      [
        call('success', { orderId: 1 }),
        call('tool_error', { orderId: 2 }),
        call('refused', { orderId: 3 }, { refusalReason: 'unattended' }),
        call('unknown', { orderId: 4, note: 'late again', api_key: 'k-1' }),
        call(null, { orderId: 5, link: 'x/s3cret' }),
        call('success', { orderId: 6 }, { tool: 'find_order' }),
      ],
      [
        'done',
        '',
        'External changes of this script:',
        '- success, mcp__shop__cancel_order: orderId=1',
        '- tool_error, mcp__shop__cancel_order: orderId=2',
        '- refused (unattended), mcp__shop__cancel_order: orderId=3',
        '- unknown, mcp__shop__cancel_order: orderId=4',
        '- unknown, mcp__shop__cancel_order: orderId=5, link=x/[redacted]',
      ].join('\n'),
    ],
    [
      'nothing after a script that changed nothing',
      [
        call('success', { orderId: 6 }, { tool: 'find_order' }),
        call('recorded', { orderId: 7 }),
        call(
          'refused',
          { orderId: 8 },
          { refusalReason: 'changing_in_read_run' },
        ),
        call(
          'refused',
          {},
          { tool: 'no_such_tool', refusalReason: 'tool_not_in_definition' },
        ),
      ],
      'done',
    ],
  ])('%s', async (_, calls, expected) => {
    expect(await after(calls)).toBe(expected);
  });
});
