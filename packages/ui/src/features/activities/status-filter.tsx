'use client';

import { ListChecksIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import {
  ActivityStatusSchema,
  type ActivityStatus,
} from '@overture-os/contracts';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../elements';
import { TrackerStatusGlyph } from '../tracker/tracker-status';

export type StatusChoice = 'all' | ActivityStatus;

/** "Show": every activity, or the ones of one status, each status with its icon. */
export function StatusFilter({
  value,
  onChange,
}: {
  value: StatusChoice;
  onChange: (value: StatusChoice) => void;
}) {
  const t = useTranslations('shell.panel');

  const items = [
    {
      value: 'all' as const,
      label: t('overview.all'),
      glyph: <ListChecksIcon aria-hidden className="text-muted-foreground" />,
    },
    ...ActivityStatusSchema.options.map((status) => ({
      value: status,
      label: t(`activity.status.${status}`),
      glyph: <TrackerStatusGlyph status={status} />,
    })),
  ];

  return (
    <Select<StatusChoice>
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      items={items}
    >
      <SelectTrigger
        size="sm"
        aria-label={t('activity.filter')}
        className="w-48"
      >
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
