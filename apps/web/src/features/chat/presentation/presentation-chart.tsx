'use client';

import type { PresentArgs } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';

type Leaf = Exclude<PresentArgs['blocks'][number], { kind: 'card' }>;
type Chart = Extract<Leaf, { kind: 'chart' }>;

const W = 480;
const H = 192;
const LEFT = 48;
const TOP = 12;
const RIGHT = 10;
const BOTTOM = 34;

/** Bounded, static chart from validated numeric values; nulls are gaps, never zeroes. */
export function PresentationChart({ chart }: { chart: Chart }) {
  const t = useTranslations('chat.presentation');
  const format = useFormatter();
  const values = chart.points.flatMap(({ values }) =>
    values.filter((value): value is number => value !== null),
  );
  const scale = Math.max(1, ...values.map(Math.abs));
  const min = Math.min(0, ...values.map((value) => value / scale));
  const upper = Math.max(0, ...values.map((value) => value / scale));
  const max = min === upper ? 1 / scale : upper;
  const span = max - min;
  const width = W - LEFT - RIGHT;
  const height = H - TOP - BOTTOM;
  const band = width / chart.points.length;
  const barWidth = (band * 0.8) / chart.series.length;
  const x = (i: number) => LEFT + (i + 0.5) * band;
  const y = (value: number) => TOP + ((max - value / scale) / span) * height;
  const color = (i: number) => `var(--chart-${i + 1})`;
  const ticks = [min, min + span / 2, max].map((value) => value * scale);
  const shownLabels = Math.max(1, Math.ceil(chart.points.length / 5));

  return (
    <figure className="min-w-0">
      <figcaption className="font-medium">
        {chart.title}
        {chart.unit && (
          <span className="text-muted-foreground"> · {chart.unit}</span>
        )}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 w-full"
        role="img"
        aria-label={chart.title}
      >
        {ticks.map((value, i) => (
          <g key={i}>
            <line
              x1={LEFT}
              x2={W - RIGHT}
              y1={y(value)}
              y2={y(value)}
              stroke="var(--border)"
            />
            <text
              x={LEFT - 5}
              y={y(value) + 4}
              textAnchor="end"
              fontSize="10"
              fill="var(--muted-foreground)"
            >
              {format.number(value, {
                notation: 'compact',
                maximumFractionDigits: 1,
              })}
            </text>
          </g>
        ))}
        {chart.series.map((_, seriesIndex) => {
          if (chart.variant === 'bar')
            return (
              <g key={seriesIndex}>
                {chart.points.map((point, i) => {
                  const value = point.values[seriesIndex];
                  if (value === null) return null;
                  return (
                    <rect
                      key={i}
                      x={x(i) - band * 0.4 + seriesIndex * barWidth}
                      y={Math.min(y(value), y(0))}
                      width={Math.max(0.5, barWidth - 1)}
                      height={Math.abs(y(value) - y(0))}
                      rx="1"
                      fill={color(seriesIndex)}
                    />
                  );
                })}
              </g>
            );
          const segments: string[] = [];
          let previous = false;
          chart.points.forEach((point, i) => {
            const value = point.values[seriesIndex];
            if (value === null) {
              previous = false;
              return;
            }
            segments.push(`${previous ? 'L' : 'M'}${x(i)},${y(value)}`);
            previous = true;
          });
          return (
            <g key={seriesIndex}>
              <path
                d={segments.join(' ')}
                fill="none"
                stroke={color(seriesIndex)}
                strokeWidth="2"
              />
              {chart.points.map((point, i) => {
                const value = point.values[seriesIndex];
                return value === null ? null : (
                  <circle
                    key={i}
                    cx={x(i)}
                    cy={y(value)}
                    r="2"
                    fill={color(seriesIndex)}
                  />
                );
              })}
            </g>
          );
        })}
        {chart.points.map((point, i) =>
          i % shownLabels === 0 ? (
            <text
              key={i}
              x={x(i)}
              y={H - 13}
              textAnchor="middle"
              fontSize="10"
              fill="var(--muted-foreground)"
            >
              {point.label.length > 12
                ? `${point.label.slice(0, 11)}…`
                : point.label}
            </text>
          ) : null,
        )}
      </svg>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {chart.series.map((name, i) => (
          <span key={i} className="flex items-center gap-1">
            <span
              className="size-2 rounded-sm"
              style={{ backgroundColor: color(i) }}
            />
            {name}
          </span>
        ))}
      </div>
      <details className="text-muted-foreground mt-2 text-xs">
        <summary className="focus-inset cursor-pointer">{t('values')}</summary>
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead>
              <tr>
                <th scope="col" className="p-1">
                  {t('label')}
                </th>
                {chart.series.map((name, i) => (
                  <th key={i} scope="col" className="p-1">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chart.points.map((point, i) => (
                <tr key={i} className="border-border border-t">
                  <th scope="row" className="p-1 font-normal">
                    {point.label}
                  </th>
                  {point.values.map((value, j) => (
                    <td key={j} className="p-1">
                      {value === null ? t('unknown') : format.number(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
