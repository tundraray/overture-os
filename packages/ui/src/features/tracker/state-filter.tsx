'use client';

import { ListChecksIcon, ListFilterIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { TrackerTaskState } from '@overture-os/contracts';

import { Button } from '../../button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../dropdown-menu';
import { cn } from '../../utils';

import { TrackerStatusGlyph } from './tracker-status';

export type StateChoice = 'all' | TrackerTaskState;

/** The states in the order of the menu. */
const STATES: readonly TrackerTaskState[] = [
  'in_progress',
  'waiting_for_you',
  'failed',
  'paused',
  'scheduled',
  'not_scheduled',
  'done',
];

/** "Show": every task, or the ones in one state, whose word then stands on the button. */
export function StateFilter({
  value,
  onChange,
}: {
  value: StateChoice;
  onChange: (value: StateChoice) => void;
}) {
  const t = useTranslations('tracker');
  const chosen = value === 'all' ? null : t(`state.${value}`);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn(
              chosen !== null && 'w-auto bg-state-active px-2 touch:w-auto',
            )}
            aria-label={t('list.filter', { item: chosen ?? t('list.all') })}
          />
        }
      >
        <ListFilterIcon aria-hidden />
        {chosen}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next: StateChoice) => onChange(next)}
        >
          <DropdownMenuRadioItem value="all" closeOnClick>
            <ListChecksIcon aria-hidden className="text-muted-foreground" />
            {t('list.all')}
          </DropdownMenuRadioItem>
          {STATES.map((state) => (
            <DropdownMenuRadioItem key={state} value={state} closeOnClick>
              <TrackerStatusGlyph status={state} />
              {t(`state.${state}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
