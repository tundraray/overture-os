'use client';

import { COMPOSER_ICON_BUTTON } from './composer-add-menu';
import { cn } from './utils';
import { TooltipIconButton } from './tooltip-icon-button';
import { useTranslations } from 'use-intl';
import { ListChecksIcon } from 'lucide-react';

export function PlanToggle({
  on,
  onChange,
  disabled,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('chat.composer.plan');
  return (
    <TooltipIconButton
      tooltip={t('hint')}
      side="bottom"
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t('name')}
      aria-pressed={on}
      onClick={() => onChange(!on)}
      disabled={disabled}
      className={cn(
        COMPOSER_ICON_BUTTON,
        on &&
          'bg-state-active hover:bg-state-active text-foreground w-auto gap-1.5 px-2 touch:w-auto @max-[30rem]:w-8 @max-[30rem]:px-0 touch:@max-[30rem]:w-10',
      )}
    >
      <ListChecksIcon className="size-4" />
      {on && <span className="text-ui @max-[30rem]:hidden">{t('name')}</span>}
    </TooltipIconButton>
  );
}
