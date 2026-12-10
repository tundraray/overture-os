import { describe, expect, it } from 'vitest';

import { render, screen } from '@/test/render';
import { presentationSpec } from './presentation-spec';
import { PresentationView } from './presentation-view';

// Check the installed assistant-ui renderer, not a parallel rendering mock.
describe('visual report renderer', () => {
  it('renders checked values and a chart using the component allowlist', () => {
    const spec = presentationSpec(
      {
        title: 'Execution report',
        blocks: [
          {
            kind: 'card',
            title: 'Results',
            blocks: [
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
        ],
      },
      { server: null, state: 'done', outcome: 'success' },
    );
    if (spec === null) throw new Error('valid report has no spec');
    render(<PresentationView spec={spec} callId="report-call" />);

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
