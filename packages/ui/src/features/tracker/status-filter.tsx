'use client';

import { ListChecksIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';

import {
  TrackerStatusGlyph,
  type ShownStatus,
  type TrackerMenuItem,
} from './tracker-status';

/** "Show": the choice of several statuses at once, then each status with its icon. */
export function StatusFilter<All extends string, Status extends ShownStatus>({
  all,
  statuses,
  value,
  onChange,
  className,
}: {
  all: { value: All; label: string };
  statuses: readonly { value: Status; label: string }[];
  value: All | Status;
  onChange: (value: All | Status) => void;
  className: string;
}) {
  const t = useTranslations('tracker.list');
  const items: TrackerMenuItem<All | Status>[] = [
    {
      ...all,
      glyph: <ListChecksIcon aria-hidden className="text-muted-foreground" />,
    },
    ...statuses.map((status) => ({
      ...status,
      glyph: <TrackerStatusGlyph status={status.value} />,
    })),
  ];
  return (
    <Select<All | Status>
      value={value}
      onValueChange={(next) => {
        const picked = items.find((item) => item.value === next);
        if (picked !== undefined) onChange(picked.value);
      }}
      items={items}
    >
      <SelectTrigger size="sm" aria-label={t('filter')} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.glyph}
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
