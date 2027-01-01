'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { TrainingView } from '@overture-os/contracts';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../elements';
import { PresentationChart } from '../chat/presentation/presentation-chart';

import { CHART_MEASURES, chartValue, type ChartMeasure } from './measures';
import { HEADING } from './styles';
import { taskBreaks, type VersionItem } from './training-items';

const keyOf = ({ check, comparison }: VersionItem): string =>
  `${check.id}:${comparison.version}`;

/** The unit by the chart's title; a count needs none. */
function unitOf(measure: ChartMeasure) {
  switch (measure) {
    case 'criteria':
    case 'costUsd':
    case 'durationMs':
      return measure;
    case 'toolCalls':
    case 'tokens':
      return null;
    default:
      return 'score';
  }
}

/**
 * The checked versions on a chart of one measure, a column per version of each completed check, with the choice of the
 * measure and of the version the tab compares.
 */
export function VersionChart({
  view,
  items,
  item,
  onSelect,
}: {
  view: TrainingView;
  items: readonly VersionItem[];
  item: VersionItem;
  onSelect: (item: VersionItem) => void;
}) {
  const t = useTranslations('library.check');
  const tMeasures = useTranslations('library.measures');
  const [measure, setMeasure] = useState<ChartMeasure>('criteria');

  const measures = CHART_MEASURES.filter((key) =>
    items.some(
      ({ comparison }) => chartValue(comparison, key, 'version') !== null,
    ),
  );

  const severalChecks = items.some(({ check }) => check.id !== item.check.id);
  const compares = items.some(({ check }) => check.compareWith !== null);
  const unit = unitOf(measure);

  const select = (chosen: VersionItem | undefined): void => {
    if (chosen !== undefined) onSelect(chosen);
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className={HEADING}>{t('versions')}</h2>
      <div className="flex flex-wrap gap-3">
        <ChoiceField
          label={t('show')}
          value={measure}
          onChange={setMeasure}
          items={measures.map((key) => ({
            value: key,
            label: tMeasures(`name.${key}`),
          }))}
        />
        <ChoiceField
          label={t('versionField')}
          value={keyOf(item)}
          onChange={(key) =>
            select(items.find((candidate) => keyOf(candidate) === key))
          }
          items={items.map((candidate) => ({
            value: keyOf(candidate),
            label: t('item', {
              version: candidate.comparison.version,
              number: candidate.check.number,
              active:
                candidate.comparison.version === view.activeVersion
                  ? 'yes'
                  : 'no',
            }),
          }))}
        />
      </div>
      <PresentationChart
        chart={{
          kind: 'chart',
          variant: 'line',
          title: tMeasures(`name.${measure}`),
          ...(unit !== null && { unit: tMeasures(`unit.${unit}`) }),
          series: [t('seriesVersion'), ...(compares ? [t('seriesBase')] : [])],
          points: items.map(({ check, comparison }) => ({
            label: t(severalChecks ? 'columnOfCheck' : 'column', {
              version: comparison.version,
              number: check.number,
            }),
            values: [
              chartValue(comparison, measure, 'version'),
              ...(compares ? [chartValue(comparison, measure, 'base')] : []),
            ],
          })),
        }}
        columns={{
          selected: items.indexOf(item),
          onSelect: (index) => select(items[index]),
          breaks: taskBreaks(items, view.checks),
          breakLabel: t('otherTasks'),
        }}
      />
      {severalChecks && (
        <p className="text-muted-foreground text-caption">{t('separate')}</p>
      )}
    </section>
  );
}

function ChoiceField<Value extends string>({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: Value;
  items: { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-44 flex-1 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-caption">
        {label}
      </label>
      <Select<Value>
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
        items={items}
      >
        <SelectTrigger id={id} size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
