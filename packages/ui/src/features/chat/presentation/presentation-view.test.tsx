import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import { describe, expect, it } from 'vitest';

import { render, screen } from '../../../test-support';

import { presentationSpec } from './presentation-spec';
import { PresentationView } from './presentation-view';
import { ReportFence } from './report-fence';

// Check the installed assistant-ui renderer, not a parallel rendering mock.
describe('visual report renderer', () => {
  it('renders checked values and a chart using the component allowlist', () => {
    const spec = presentationSpec(
      {
        title: 'Execution report',
        blocks: [
          { kind: 'section', title: 'Results' },
          { kind: 'metrics', items: [{ label: 'Tasks', value: '12' }] },
          { kind: 'progress', label: 'Completion', completed: 3, total: 4 },
          {
            kind: 'chart',
            title: 'Latency',
            variant: 'line',
            series: ['Milliseconds'],
            points: [
              { label: 'First', values: [0] },
              { label: 'Second', values: [null] },
              { label: 'Third', values: [0] },
            ],
          },
        ],
      },
      { server: null, state: 'done', outcome: 'success' },
    );

    if (spec === null) throw new Error('valid report has no spec');

    render(
      <PresentationView data={spec} call={{ toolCallId: 'report-call' }} />,
    );

    expect(
      screen.getByRole('heading', { name: 'Execution report' }),
    ).toBeInTheDocument();

    expect(screen.getByText('12')).toBeInTheDocument();

    expect(
      screen.getByRole('progressbar', { name: 'Completion' }),
    ).toHaveAttribute('value', '3');

    expect(screen.getByRole('img', { name: 'Latency' })).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });
});

describe('report fragment of a document', () => {
  const components = {
    Pre: ({ children }: { children?: React.ReactNode }) => (
      <pre>{children}</pre>
    ),
    Code: ({ children }: { children?: React.ReactNode }) => (
      <code>{children}</code>
    ),
  } as unknown as SyntaxHighlighterProps['components'];

  it.each([
    [
      'a report that fits the schema is drawn',
      JSON.stringify({
        title: 'Weekly',
        blocks: [{ kind: 'text', text: 'Done' }],
      }),
      true,
    ],
    [
      'text that is not a valid report stays code',
      '{"blocks": [{"kind": "html"}]}',
      false,
    ],
  ])('%s', (_, code, drawn) => {
    render(
      <ReportFence code={code} components={components} language="report" />,
    );

    expect(screen.queryByRole('heading', { name: 'Weekly' }) !== null).toBe(
      drawn,
    );

    expect(screen.queryByText(code) !== null).toBe(!drawn);
  });
});
