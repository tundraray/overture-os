'use client';

import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { PresentBlock } from '@overture-os/contracts';

import { cn } from '../../../lib';

type Chart = Extract<PresentBlock, { kind: 'chart' }>;
type Format = ReturnType<typeof useFormatter>;

/** Columns the reader chooses between, and where the points stop being comparable; a chart with an axis only. */
export type ChartColumns = {
  /** The index of the chosen point. */
  selected: number;
  onSelect: (index: number) => void;
  /** The points a dashed line with `breakLabel` stands before; the series' lines do not cross it. */
  breaks: readonly number[];
  breakLabel: string;
};

type PlotProps = { chart: Chart; width: number; columns?: ChartColumns };

const TOP = 12;
const RIGHT = 10;
const PLOT_H = 156;
const PLOT_BOTTOM = TOP + PLOT_H;
/** The room under the plot for one line of labels. */
const LABEL_LINE = 24;
const PIE_SIZE = 192;
/** About the width of a character of an axis label, in px. */
const LABEL_CHAR = 8;
/** The least distance between tilted labels that keeps them apart, in px. */
const TILTED_STEP = 18;
/** The narrowest column that can be pressed, in px. */
const COLUMN_MIN = 24;
/** The longest axis label shown whole when the labels are tilted, in characters. */
const SHORT_LABEL = 16;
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

/** An axis value: short above one, two significant digits below it. */
function compact(format: Format, value: number) {
  if (value !== 0 && Math.abs(value) < 1) {
    return format.number(value, { maximumSignificantDigits: 2 });
  }

  return format.number(value, {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
}

function shortLabel(label: string) {
  return label.length > SHORT_LABEL
    ? `${label.slice(0, SHORT_LABEL - 1)}…`
    : label;
}

/** The chart's picture, drawn at its real size, so its labels keep the size of the text around it. */
function Drawing({
  title,
  width,
  height,
  children,
}: PropsWithChildren<{ title: string; width: number; height: number }>) {
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      height={height}
      style={{ minWidth: width }}
      className="block w-full"
      role="img"
      aria-label={title}
    >
      {children}
    </svg>
  );
}

const longestOf = (labels: readonly string[]) =>
  Math.max(...labels.map((label) => label.length));

/** The plot's left edge and width: the values of the Y axis take the room their text needs. */
function useYAxis(ticks: readonly number[], width: number) {
  const format = useFormatter();
  const labels = ticks.map((value) => compact(format, value));
  const left = longestOf(labels) * LABEL_CHAR + 8;
  return { labels, left, plotWidth: width - left - RIGHT };
}

/** Horizontal grid lines with their values at the left. */
function YAxis({
  ticks,
  labels,
  y,
  left,
  right,
}: {
  ticks: number[];
  labels: string[];
  y: (v: number) => number;
  left: number;
  right: number;
}) {
  return ticks.map((value, i) => (
    <g key={i}>
      <line
        x1={left}
        x2={right}
        y1={y(value)}
        y2={y(value)}
        stroke="var(--border)"
      />
      <text
        x={left - 5}
        y={y(value) + 4}
        textAnchor="end"
        className="fill-muted-foreground text-caption"
      >
        {labels[i]}
      </text>
    </g>
  ));
}

/**
 * How the labels stand under bands of this width: in one line when the longest fits its band; otherwise shortened and
 * tilted, and thinned only when even tilted ones would overlap.
 */
function xLabelLayout(labels: readonly string[], band: number) {
  if (longestOf(labels) * LABEL_CHAR <= band) {
    return { labels, tilted: false, every: 1, height: LABEL_LINE };
  }

  const short = labels.map(shortLabel);
  return {
    labels: short,
    tilted: true,
    every: Math.max(1, Math.ceil(TILTED_STEP / band)),
    height: LABEL_LINE + longestOf(short) * LABEL_CHAR * Math.SQRT1_2,
  };
}

function XLabels({
  layout: { labels, tilted, every },
  x,
  selected,
}: {
  layout: ReturnType<typeof xLabelLayout>;
  x: (i: number) => number;
  selected?: number;
}) {
  return labels.map((label, i) =>
    i % every === 0 ? (
      <text
        key={i}
        transform={`translate(${x(i)} ${PLOT_BOTTOM + 18})${tilted ? ' rotate(-45)' : ''}`}
        textAnchor={tilted ? 'end' : 'middle'}
        className={cn(
          'pointer-events-none text-caption',
          i === selected
            ? 'fill-foreground font-semibold'
            : 'fill-muted-foreground',
        )}
      >
        {label}
      </text>
    ) : null,
  );
}

/** The columns of an axis plot under its lines: the chosen one is filled, and a press anywhere on one chooses it. */
function Columns({
  columns: { selected, onSelect },
  count,
  left,
  band,
}: {
  columns: ChartColumns;
  count: number;
  left: number;
  band: number;
}) {
  return Array.from({ length: count }, (_, i) => (
    <rect
      key={i}
      x={left + i * band}
      y={TOP}
      width={band}
      height={PLOT_H}
      onClick={() => onSelect(i)}
      className={cn(
        'cursor-pointer',
        i === selected
          ? 'fill-state-active'
          : 'fill-transparent hover:fill-state-hover',
      )}
    />
  ));
}

/** The dashed lines between points that are not comparable, each named on the line `labelY`. */
function Breaks({
  columns: { breaks, breakLabel },
  left,
  band,
  plotWidth,
  labelY,
}: {
  columns: ChartColumns;
  left: number;
  band: number;
  plotWidth: number;
  labelY: number;
}) {
  return breaks.map((i) => {
    const x = left + i * band;
    return (
      <Fragment key={i}>
        <line
          x1={x}
          x2={x}
          y1={TOP}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
          strokeDasharray="4 3"
        />
        <text
          x={x}
          y={labelY}
          textAnchor={x > left + plotWidth / 2 ? 'end' : 'start'}
          className="fill-muted-foreground text-caption"
        >
          {breakLabel}
        </text>
      </Fragment>
    );
  });
}

/**
 * Bars, lines or filled areas over the points in order; a null is a gap, never a zero. With more columns than fit, the
 * plot scrolls sideways and opens on the last ones.
 */
function AxisPlot({ chart, width: shownWidth, columns }: PlotProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const values = chart.points.flatMap(({ values }) => values.filter(present));
  const scale = scaleOf(values, PLOT_H);
  const y = (value: number) => PLOT_BOTTOM - scale.at(value);
  const axis = useYAxis(scale.ticks, shownWidth);
  const { labels, left } = axis;

  const plotWidth =
    columns === undefined
      ? axis.plotWidth
      : Math.max(axis.plotWidth, chart.points.length * COLUMN_MIN);

  const width = left + plotWidth + RIGHT;
  const band = plotWidth / chart.points.length;
  const x = (i: number) => left + (i + 0.5) * band;

  const xLabels = xLabelLayout(
    chart.points.map((p) => p.label),
    band,
  );

  const barWidth = (band * 0.8) / chart.series.length;
  const hasBreaks = columns !== undefined && columns.breaks.length > 0;
  const height = PLOT_BOTTOM + xLabels.height + (hasBreaks ? LABEL_LINE : 0);

  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ left: width });
  }, [width]);

  return (
    <div ref={scrollRef} className="overflow-x-auto">
      <Drawing title={chart.title} width={width} height={height}>
        {columns !== undefined && (
          <Columns
            columns={columns}
            count={chart.points.length}
            left={left}
            band={band}
          />
        )}
        <g className="pointer-events-none">
          <YAxis
            ticks={scale.ticks}
            labels={labels}
            y={y}
            left={left}
            right={width - RIGHT}
          />
          {hasBreaks && (
            <Breaks
              columns={columns}
              left={left}
              band={band}
              plotWidth={plotWidth}
              labelY={height - 6}
            />
          )}
          {chart.series.map((_, s) => {
            if (chart.variant === 'bar') {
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
            }

            // Runs of present values between the breaks: each run is one line, and in an area chart one filled shape down to zero.
            const runs: { i: number; value: number }[][] = [];

            for (const [i, point] of chart.points.entries()) {
              const value = point.values[s] ?? null;
              if (value === null || columns?.breaks.includes(i)) runs.push([]);
              if (value !== null) {
                (runs.at(-1) ?? runs[runs.push([]) - 1]).push({ i, value });
              }
            }

            return (
              <g key={s}>
                {runs
                  .filter((run) => run.length > 0)
                  .map((run, r) => {
                    const line = run
                      .map(
                        ({ i, value }, k) =>
                          `${k ? 'L' : 'M'}${x(i)},${y(value)}`,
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
        </g>
        <XLabels layout={xLabels} x={x} selected={columns?.selected} />
      </Drawing>
    </div>
  );
}

/** A point per item and Y series: the first series is X. */
function ScatterPlot({ chart, width }: PlotProps) {
  const format = useFormatter();
  const xs = chart.points.map((p) => p.values[0] ?? null).filter(present);
  const ys = chart.points.flatMap((p) => p.values.slice(1).filter(present));
  const yScale = scaleOf(ys, PLOT_H);
  const { labels, left, plotWidth } = useYAxis(yScale.ticks, width);
  const xScale = scaleOf(xs, plotWidth);
  const x = (value: number) => left + xScale.at(value);
  const y = (value: number) => PLOT_BOTTOM - yScale.at(value);
  return (
    <Drawing
      title={chart.title}
      width={width}
      height={PLOT_BOTTOM + LABEL_LINE}
    >
      <YAxis
        ticks={yScale.ticks}
        labels={labels}
        y={y}
        left={left}
        right={width - RIGHT}
      />
      {xScale.ticks.map((value, i) => (
        <text
          key={i}
          x={x(value)}
          y={PLOT_BOTTOM + 18}
          textAnchor={(['start', 'middle', 'end'] as const)[i]}
          className="fill-muted-foreground text-caption"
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
    </Drawing>
  );
}

/** A ring of the one series' shares, a slice per point; missing values take no slice. */
function PieSlices({ chart, width }: PlotProps) {
  const shares = chart.points.map((p) => p.values[0] ?? null);
  const total = shares.filter(present).reduce((a, b) => a + b, 0);
  const cx = width / 2;
  const cy = PIE_SIZE / 2;
  const radius = PIE_SIZE / 2 - 8;
  const inner = radius * 0.55;
  let angle = -Math.PI / 2;

  const at = (r: number, a: number) =>
    `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;

  return shares.map((share, i) => {
    if (share === null || share === 0 || total === 0) return null;

    const sweep = (share / total) * Math.PI * 2;
    const start = angle;
    angle += sweep;

    if (sweep >= Math.PI * 2 - 1e-6) {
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
    }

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

function PiePlot({ chart, width }: PlotProps) {
  return (
    <Drawing title={chart.title} width={width} height={PIE_SIZE}>
      <PieSlices chart={chart} width={width} />
    </Drawing>
  );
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

const PLOTS: Record<Chart['variant'], (props: PlotProps) => ReactNode> = {
  bar: AxisPlot,
  line: AxisPlot,
  area: AxisPlot,
  scatter: ScatterPlot,
  pie: PiePlot,
};

/** The element's width, followed as it changes. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;

    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}

function legendNames(chart: Chart) {
  if (chart.variant === 'pie') return chart.points.map((p) => p.label);

  return chart.variant === 'scatter' ? chart.series.slice(1) : chart.series;
}

/** Bounded chart from validated numeric values; nulls are gaps, never zeroes. */
export function PresentationChart({
  chart: given,
  columns,
}: {
  chart: Chart;
  columns?: ChartColumns;
}) {
  // A ring with more slices than the palette has colours would repeat a colour: its slices are drawn as bars instead.
  const chart: Chart =
    given.variant === 'pie' && given.points.length > CHART_COLORS
      ? { ...given, variant: 'bar' }
      : given;

  const Plot = PLOTS[chart.variant];
  const [plotRef, width] = useWidth();
  return (
    <figure className="min-w-0">
      <figcaption className="font-medium">
        {chart.title}
        {chart.unit && (
          <span className="text-muted-foreground"> · {chart.unit}</span>
        )}
      </figcaption>
      <div ref={plotRef} className="mt-2">
        <Plot chart={chart} width={width} columns={columns} />
      </div>
      <Legend names={legendNames(chart)} />
      <ValuesTable chart={chart} />
    </figure>
  );
}
