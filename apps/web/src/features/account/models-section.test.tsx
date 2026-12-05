import { render, screen, within } from '@/test/render';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { MyModels } from '@overture-os/contracts';
import { PLAIN_MY_MODEL } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { ModelsSection } from './models-section';

const API = 'http://api.test';
// Intl separates a Russian amount and its currency sign with U+00A0.

function serveModels(body: MyModels): void {
  server.use(
    http.get(`${API}/api/access/models`, () => HttpResponse.json(body)),
  );
}

const cellsOf = (row: HTMLElement): string[] =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '');

describe('«Models and spending» (MA-02)', () => {
  // AC-23.1, DC-9: remaining never below zero, «no limit» without a quota, the exhausted label.
  it('shows a row per allowed model with spend, quota and remaining, «no limit» without a quota and «Quota used up» with remaining $0.00', async () => {
    serveModels({
      month: '2026-11',
      models: [
        {
          model: 'anthropic/haiku',
          name: 'Haiku',
          unavailableReason: null,
          spentUsd: 3.1,
          quotaUsd: null,
          remainingUsd: null,
          exhausted: false,
          ...PLAIN_MY_MODEL,
        },
        {
          model: 'anthropic/opus',
          name: 'Opus',
          unavailableReason: null,
          spentUsd: 12.5,
          quotaUsd: 50,
          remainingUsd: 37.5,
          exhausted: false,
          ...PLAIN_MY_MODEL,
        },
        {
          model: 'anthropic/sonnet',
          name: 'Sonnet',
          unavailableReason: null,
          spentUsd: 100.4,
          quotaUsd: 100,
          remainingUsd: 0,
          exhausted: true,
          ...PLAIN_MY_MODEL,
        },
      ],
      startModel: null,
    });
    render(<ModelsSection />);

    expect(
      await screen.findByRole('heading', {
        name: 'Models and spending for November',
      }),
    ).toBeInTheDocument();
    const table = screen.getByRole('table');
    const header = within(table)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(header).toEqual(['Model', 'Spending', 'Quota', 'Remaining']);
    const [, haiku, opus, sonnet] = within(table).getAllByRole('row');
    // The name cell holds the provider Caption under the name (model-providers MP-08).
    expect(cellsOf(haiku!)).toEqual([
      'Haikuanthropic',
      '$3.10',
      'no limit',
      '—',
    ]);
    expect(cellsOf(opus!)).toEqual([
      'Opusanthropic',
      '$12.50',
      '$50',
      '$37.50',
    ]);
    expect(cellsOf(sonnet!)).toEqual([
      'Sonnetanthropic',
      '$100.40',
      '$100',
      '$0.00Quota used up',
    ]);
  });

  // AC-23.1: an employee with no allowed model reads MC-9 instead of an empty table.
  it('shows MC-9 when the list is empty', async () => {
    serveModels({ month: '2026-11', models: [], startModel: null });
    render(<ModelsSection />);

    expect(
      await screen.findByText(
        'No model is allowed for you. Contact your Overture OS administrator.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
