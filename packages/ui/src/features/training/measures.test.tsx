import { describe, expect, it } from 'vitest';

import type { ComparisonRow } from '@overture-os/contracts';

import { render, screen } from '../../test-support';

import { MeasureRow } from './measures';

const row = (
  key: ComparisonRow['key'],
  base: number,
  version: number,
  change: ComparisonRow['change'],
): ComparisonRow => ({
  key,
  base,
  version,
  difference: version - base,
  change,
});

describe('the difference of a comparison line', () => {
  // Catches: a drop in cost shown as a loss, or a wrong wording of how far a line moved.
  it.each<[ComparisonRow, string]>([
    [row('criteria', 3, 5, 'gain'), '▲ 2'],
    [row('costUsd', 0.5, 0.25, 'gain'), '▲ 50% cheaper'],
    [row('durationMs', 1000, 1500, 'loss'), '▼ 50% slower'],
    [row('errors', 1, 3, 'loss'), '▼ 2 more'],
    [row('toolCalls', 0, 3, 'loss'), '▼ 3 more'],
    [row('toolCalls', 1000, 1001, 'loss'), '▼ by less than 1%'],
    [row('correctness', 3, 3.05, 'gain'), '▲ < 0.1'],
  ])('%o reads %s', (line, text) => {
    render(
      <ul>
        <MeasureRow
          row={line}
          comparison={{
            version: 2,
            tasks: 1,
            criteriaTotal: 5,
            unverified: { base: 0, version: 0 },
            rows: [line],
          }}
          compareWith={1}
        />
      </ul>,
    );

    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
