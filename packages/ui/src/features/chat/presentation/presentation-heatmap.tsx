'use client';

import { useFormatter, useTranslations } from 'use-intl';

import type { PresentBlock } from '@overture-os/contracts';

type Heatmap = Extract<PresentBlock, { kind: 'heatmap' }>;

/**
 * A grid of values as a table: each cell keeps its number and is tinted with `--chart-1` by its share between the
 * smallest and the largest value; a missing value stays untinted.
 */
export function PresentationHeatmap({ heatmap }: { heatmap: Heatmap }) {
  const t = useTranslations('chat.presentation');
  const format = useFormatter();

  const values = heatmap.matrix.flatMap(({ values }) =>
    values.filter((value): value is number => value !== null),
  );

  const min = Math.min(...values);
  const span = Math.max(...values) - min;

  const tint = (value: number) =>
    `color-mix(in oklab, var(--chart-1) ${Math.round(
      10 + (span === 0 ? 1 : (value - min) / span) * 70,
    )}%, transparent)`;

  return (
    <figure className="min-w-0">
      <figcaption className="font-medium">
        {heatmap.title}
        {heatmap.unit && (
          <span className="text-muted-foreground"> · {heatmap.unit}</span>
        )}
      </figcaption>
      <div className="mt-2 overflow-x-auto">
        <table className="border-separate border-spacing-0.5 text-center text-caption tabular-nums">
          <thead>
            <tr>
              <th scope="col" className="sr-only">
                {t('label')}
              </th>
              {heatmap.columns.map((column, i) => (
                <th
                  key={i}
                  scope="col"
                  className="text-muted-foreground px-1 font-normal"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heatmap.matrix.map((row, i) => (
              <tr key={i}>
                <th
                  scope="row"
                  className="text-muted-foreground pr-2 text-left font-normal whitespace-nowrap"
                >
                  {row.label}
                </th>
                {row.values.map((value, j) => (
                  <td
                    key={j}
                    className="min-w-7 rounded-sm px-1 py-1"
                    style={
                      value === null
                        ? undefined
                        : { backgroundColor: tint(value) }
                    }
                  >
                    {value === null ? (
                      <span className="text-muted-foreground">
                        <span aria-hidden>·</span>
                        <span className="sr-only">{t('unknown')}</span>
                      </span>
                    ) : (
                      format.number(value, {
                        notation: 'compact',
                        maximumFractionDigits: 1,
                      })
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
