'use client';

import type { PresentBlock } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type Chart = Extract<PresentBlock, { kind: 'chart' }>;
type Format = ReturnType<typeof useFormatter>;

const W = 480;
const H = 192;
const LEFT = 48;
const TOP = 12;
const RIGHT = 10;
const BOTTOM = 34;
const PLOT_W = W - LEFT - RIGHT;
const PLOT_H = H - TOP - BOTTOM;
const CHART_COLORS = 5;

/** The theme's chart colour of a series or a slice; the palette repeats past its last colour. */
const color = (i: number) => `var(--chart-${(i % CHART_COLORS) + 1})`;

const present = (value: number | null): value is number => value !== null;

/**
 * A linear scale over the values and zero, with three ticks. Values are divided by the largest magnitude first, so
 * extreme numbers do not overflow the span; all-zero values span 0 to 1.
 */
function scaleOf(values: readonly number[], length: number) {
  const unit = Math.max(1, ...values.map(Math.abs));
  const low = Math.min(0, ...values.map((value) => value / unit));
  const high = Math.max(0, ...values.map((value) => value / unit));
  const span = high === low ? 1 / unit : high - low;
  return {
    at: (value: number) => ((value / unit - low) / span) * length,
    ticks: [low, low + span / 2, low + span].map((tick) => tick * unit),
  };
}

function compact(format: Format, value: number) {
  return format.number(value, {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
}

function shortLabel(label: string) {
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
}

/** Horizontal grid lines with their values at the left. */
function YAxis({ ticks, y }: { ticks: number[]; y: (v: number) => number }) {
  const format = useFormatter();
  return ticks.map((value, i) => (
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
        {compact(format, value)}
      </text>
    </g>
  ));
}

/** Labels under the plot, thinned to about five. */
function XLabels({
  labels,
  x,
}: {
  labels: string[];
  x: (i: number) => number;
}) {
  const every = Math.max(1, Math.ceil(labels.length / 5));
  return labels.map((label, i) =>
    i % every === 0 ? (
      <text
        key={i}
        x={x(i)}
        y={H - 13}
        textAnchor="middle"
        fontSize="10"
        fill="var(--muted-foreground)"
      >
        {label}
      </text>
    ) : null,
  );
}

/** Bars, lines or filled areas over the points in order; a null is a gap, never a zero. */
function AxisPlot({ chart }: { chart: Chart }) {
  const values = chart.points.flatMap(({ values }) => values.filter(present));
  const scale = scaleOf(values, PLOT_H);
  const y = (value: number) => TOP + PLOT_H - scale.at(value);
  const band = PLOT_W / chart.points.length;
  const x = (i: number) => LEFT + (i + 0.5) * band;
  const barWidth = (band * 0.8) / chart.series.length;
  return (
    <>
      <YAxis ticks={scale.ticks} y={y} />
      {chart.series.map((_, s) => {
        if (chart.variant === 'bar')
          return chart.points.map((point, i) => {
            const value = point.values[s] ?? null;
            return value === null ? null : (
              <rect
                key={`${s}-${i}`}
                x={x(i) - band * 0.4 + s * barWidth}
                y={Math.min(y(value), y(0))}
                width={Math.max(0.5, barWidth - 1)}
                height={Math.abs(y(value) - y(0))}
                rx="1"
                fill={color(s)}
              />
            );
          });
        // Runs of present values: each run is one line, and in an area chart one filled shape down to zero.
        const runs: { i: number; value: number }[][] = [];
        chart.points.forEach((point, i) => {
          const value = point.values[s] ?? null;
          if (value === null) runs.push([]);
          else (runs.at(-1) ?? runs[runs.push([]) - 1]).push({ i, value });
        });
        return (
          <g key={s}>
            {runs
              .filter((run) => run.length > 0)
              .map((run, r) => {
                const line = run
                  .map(
                    ({ i, value }, k) => `${k ? 'L' : 'M'}${x(i)},${y(value)}`,
                  )
                  .join(' ');
                return (
                  <g key={r}>
                    {chart.variant === 'area' && (
                      <path
                        d={`${line} L${x(run.at(-1)!.i)},${y(0)} L${x(run[0]!.i)},${y(0)} Z`}
                        fill={color(s)}
                        fillOpacity="0.2"
                      />
                    )}
                    <path
                      d={line}
                      fill="none"
                      stroke={color(s)}
                      strokeWidth="2"
                    />
                    {run.map(({ i, value }) => (
                      <circle
                        key={i}
                        cx={x(i)}
                        cy={y(value)}
                        r="2"
                        fill={color(s)}
                      />
                    ))}
                  </g>
                );
              })}
          </g>
        );
      })}
      <XLabels labels={chart.points.map((p) => shortLabel(p.label))} x={x} />
    </>
  );
}

/** A point per item and Y series: the first series is X. */
function ScatterPlot({ chart }: { chart: Chart }) {
  const format = useFormatter();
  const xs = chart.points.map((p) => p.values[0] ?? null).filter(present);
  const ys = chart.points.flatMap((p) => p.values.slice(1).filter(present));
  const xScale = scaleOf(xs, PLOT_W);
  const yScale = scaleOf(ys, PLOT_H);
  const x = (value: number) => LEFT + xScale.at(value);
  const y = (value: number) => TOP + PLOT_H - yScale.at(value);
  return (
    <>
      <YAxis ticks={yScale.ticks} y={y} />
      {xScale.ticks.map((value, i) => (
        <text
          key={i}
          x={x(value)}
          y={H - 13}
          textAnchor="middle"
          fontSize="10"
          fill="var(--muted-foreground)"
        >
          {compact(format, value)}
        </text>
      ))}
      {chart.points.map((point, i) => {
        const px = point.values[0] ?? null;
        return px === null
          ? null
          : point.values.slice(1).map((py, s) =>
              py === null ? null : (
                <circle
                  key={`${i}-${s}`}
                  cx={x(px)}
                  cy={y(py)}
                  r="3.5"
                  fill={color(s)}
                  fillOpacity="0.85"
                >
                  <title>{point.label}</title>
                </circle>
              ),
            );
      })}
    </>
  );
}

/** A ring of the one series' shares, a slice per point; missing values take no slice. */
function PiePlot({ chart }: { chart: Chart }) {
  const shares = chart.points.map((p) => p.values[0] ?? null);
  const total = shares.filter(present).reduce((a, b) => a + b, 0);
  const cx = W / 2;
  const cy = H / 2;
  const radius = H / 2 - 8;
  const inner = radius * 0.55;
  let angle = -Math.PI / 2;
  const at = (r: number, a: number) =>
    `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
  return shares.map((share, i) => {
    if (share === null || share === 0 || total === 0) return null;
    const sweep = (share / total) * Math.PI * 2;
    const start = angle;
    angle += sweep;
    if (sweep >= Math.PI * 2 - 1e-6)
      return (
        <circle
          key={i}
          cx={cx}
          cy={cy}
          r={(radius + inner) / 2}
          fill="none"
          stroke={color(i)}
          strokeWidth={radius - inner}
        />
      );
    const large = sweep > Math.PI ? 1 : 0;
    return (
      <path
        key={i}
        d={`M${at(radius, start)} A${radius},${radius} 0 ${large} 1 ${at(radius, angle)} L${at(inner, angle)} A${inner},${inner} 0 ${large} 0 ${at(inner, start)} Z`}
        fill={color(i)}
        stroke="var(--background)"
        strokeWidth="1"
      />
    );
  });
}

function Legend({ names }: { names: readonly string[] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption">
      {names.map((name, i) => (
        <span key={i} className="flex items-center gap-1">
          <span
            className="size-2 rounded-sm"
            style={{ backgroundColor: color(i) }}
          />
          {name}
        </span>
      ))}
    </div>
  );
}

/** The chart's numbers as a table: the readable form of every variant. */
function ValuesTable({ chart }: { chart: Chart }) {
  const t = useTranslations('chat.presentation');
  const format = useFormatter();
  return (
    <details className="text-muted-foreground mt-2 text-caption">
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
  );
}

const PLOTS: Record<Chart['variant'], (props: { chart: Chart }) => ReactNode> =
  {
    bar: AxisPlot,
    line: AxisPlot,
    area: AxisPlot,
    scatter: ScatterPlot,
    pie: PiePlot,
  };

/** Bounded, static chart from validated numeric values; nulls are gaps, never zeroes. */
export function PresentationChart({ chart: given }: { chart: Chart }) {
  // A ring with more slices than the palette has colours would repeat a colour: its slices are drawn as bars instead.
  const chart: Chart =
    given.variant === 'pie' && given.points.length > CHART_COLORS
      ? { ...given, variant: 'bar' }
      : given;
  const Plot = PLOTS[chart.variant];
  return (
    <figure className="min-w-0">
      <figcaption className="font-medium">
        {chart.title}
        {chart.unit && (
          <span className="text-muted-foreground"> · {chart.unit}</span>
        )}
      </figcaption>
      {/* Never narrower than its drawing, so its 10 px labels stay readable; a narrow column scrolls the block. */}
      <div className="mt-2 overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          style={{ minWidth: W }}
          role="img"
          aria-label={chart.title}
        >
          <Plot chart={chart} />
        </svg>
      </div>
      <Legend
        names={
          chart.variant === 'pie'
            ? chart.points.map((p) => p.label)
            : chart.variant === 'scatter'
              ? chart.series.slice(1)
              : chart.series
        }
      />
      <ValuesTable chart={chart} />
    </figure>
  );
}
