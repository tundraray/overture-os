'use client';

import { useTranslations } from 'next-intl';

import { Button, cn, TableCell, TableRow } from '@overture-os/ui';

import type { LevelTableClasses } from './level-table';

/** The row of a level table that says nothing matches, with "Reset the filter". */
export function NoMatchesRow({
  table,
  colSpan,
  text,
  onReset,
}: {
  table: LevelTableClasses;
  colSpan: number;
  text: string;
  onReset: () => void;
}) {
  const t = useTranslations('admin.levels');
  return (
    <TableRow className={cn(table.pickerRow, 'hover:bg-transparent')}>
      <TableCell
        colSpan={colSpan}
        className={cn(table.pickerCell, 'px-3 py-3')}
      >
        <span className="flex flex-wrap items-center gap-2 text-ui text-muted-foreground">
          {text}
          <Button type="button" variant="ghost" size="sm" onClick={onReset}>
            {t('resetFilter')}
          </Button>
        </span>
      </TableCell>
    </TableRow>
  );
}
