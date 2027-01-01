'use client';

import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import {
  QualityDimensionSchema,
  type Comparison,
  type ComparisonKey,
  type ComparisonRow,
  type QualityDimension,
} from '@overture-os/contracts';

import { formatDuration } from '../../lib';

export const SPEND_KEYS = [
  'costUsd',
  'durationMs',
  'modelCalls',
  'toolCalls',
  'inputTokens',
  'outputTokens',
  'toolResultChars',
  'errors',
] as const satisfies readonly ComparisonKey[];

/** What the chart shows: a line of the comparison, or the input and output tokens together. */
export type ChartMeasure =
  | 'criteria'
  | QualityDimension
  | 'costUsd'
  | 'durationMs'
  | 'toolCalls'
  | 'tokens';

export const CHART_MEASURES: readonly ChartMeasure[] = [
  'criteria',
  ...QualityDimensionSchema.options,
  'costUsd',
  'durationMs',
  'toolCalls',
  'tokens',
];

const MS_PER_MINUTE = 60_000;

const isDimension = (key: string): key is QualityDimension =>
  QualityDimensionSchema.safeParse(key).success;

export const rowOf = (
  { rows }: Comparison,
  key: ComparisonKey,
): ComparisonRow | undefined => rows.find((row) => row.key === key);

/** The value of one side on the chart, in the measure's unit; `null` — the side has none. */
export function chartValue(
  comparison: Comparison,
  measure: ChartMeasure,
  side: 'base' | 'version',
): number | null {
  const valueOf = (key: ComparisonKey) =>
    rowOf(comparison, key)?.[side] ?? null;

  if (measure === 'tokens') {
    const input = valueOf('inputTokens');
    const output = valueOf('outputTokens');
    return input === null || output === null ? null : input + output;
  }

  const value = valueOf(measure);
  if (value === null) return null;
  if (measure === 'durationMs') return value / MS_PER_MINUTE;

  return measure === 'criteria'
    ? (value / comparison.criteriaTotal) * 100
    : value;
}

/** Money of a training; a cost under a cent reads «< 0,01 $» instead of «0,00 $». */
export function useUsdAmount(): (value: number) => string {
  const format = useFormatter();
  const t = useTranslations('formats');
  return (value) =>
    value > 0 && value < 0.01
      ? t('usdUnderCent', { amount: format.number(0.01, 'usd') })
      : format.number(value, 'usd');
}

/** Values of a comparison's lines as text; `criteriaTotal` stands by the number of criteria met. */
function useMeasureValue() {
  const t = useTranslations('library.measures');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const usd = useUsdAmount();

  return (key: ComparisonKey, value: number, criteriaTotal?: number) => {
    if (key === 'costUsd') return usd(value);
    if (key === 'durationMs') return formatDuration(tFormats, value);
    if (isDimension(key)) return format.number(value, 'quality');

    return key === 'criteria' && criteriaTotal !== undefined
      ? t('outOf', { count: value, total: criteriaTotal })
      : format.number(value);
  };
}

/** How far a line moved: a word with the percent or the number, a bare number for the criteria and the scores. */
function useDifference() {
  const t = useTranslations('library.measures.difference');
  const format = useFormatter();
  const valueText = useMeasureValue();

  return ({ key, base, difference }: ComparisonRow): string | null => {
    if (base === null || difference === null || difference === 0) return null;

    const size = Math.abs(difference);
    if (key === 'criteria') return format.number(size);
    if (isDimension(key)) {
      return size < 0.1
        ? t('underTenth', { tenth: format.number(0.1, 'quality') })
        : format.number(size, 'quality');
    }

    const more = difference > 0 ? 'yes' : 'no';
    if (key === 'errors' || key === 'critical' || base === 0) {
      return t('number', { more, amount: valueText(key, size) });
    }

    const percent = Math.round((size / base) * 100);
    if (percent === 0) return t('underPercent');

    return t('percent', { measure: key, more, percent });
  };
}

const SIGNS = {
  gain: { sign: '▲', className: 'text-success' },
  loss: { sign: '▼', className: 'text-warning' },
  same: { sign: '=', className: 'text-muted-foreground' },
} as const;

/**
 * A line of a comparison: its name, «before → after» and the difference with its sign, read by a screen reader as one
 * phrase. Without a compared version there is the version's value alone.
 */
export function MeasureRow({
  row,
  comparison: { version, criteriaTotal },
  compareWith,
}: {
  row: ComparisonRow;
  comparison: Comparison;
  compareWith: number | null;
}) {
  const t = useTranslations('library.measures');
  const difference = useDifference();
  const valueText = useMeasureValue();

  const name = t(`name.${row.key}`);
  const value = valueText(row.key, row.version, criteriaTotal);
  if (row.base === null || compareWith === null) {
    return <MeasureLine name={name} value={value} />;
  }

  const base = valueText(row.key, row.base, criteriaTotal);
  const text = difference(row);
  const { sign, className } = SIGNS[row.change ?? 'same'];
  return (
    <MeasureLine
      name={name}
      value={`${base} → ${value}`}
      spoken={t('spoken', {
        name,
        compareWith,
        base,
        version,
        value,
        change: row.change ?? 'same',
        difference: text ?? 'none',
      })}
    >
      <span className={className}>
        {sign}
        {text !== null && ` ${text}`}
      </span>
    </MeasureLine>
  );
}

/** A name with its value at the right; the value goes under the name when it does not fit. */
export function MeasureLine({
  name,
  value,
  spoken,
  children,
}: {
  name: string;
  value: string;
  /** The line's phrase for a screen reader; without it the line is read as it shows. */
  spoken?: string;
  children?: ReactNode;
}) {
  const hidden = spoken === undefined ? undefined : true;
  return (
    <li className="text-foreground text-ui flex flex-wrap items-baseline justify-between gap-x-3 py-1">
      {spoken !== undefined && <span className="sr-only">{spoken}</span>}
      <span aria-hidden={hidden}>{name}</span>
      <span
        aria-hidden={hidden}
        className="ms-auto flex flex-wrap justify-end gap-x-3 tabular-nums"
      >
        <span>{value}</span>
        {children}
      </span>
    </li>
  );
}
