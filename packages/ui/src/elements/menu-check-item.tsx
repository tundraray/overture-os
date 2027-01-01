'use client';

import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { CheckIcon, LoaderCircleIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';

import { cn } from '../lib';

import { ROW_MARK } from './combobox';
import { DROPDOWN_MENU_ROW } from './dropdown-menu';

/**
 * A radio row of a menu: the check (or the saving spinner) on the left, the name, and on the right a description or a
 * badge. The press does not close the menu: whoever saves the choice does.
 */
export function MenuCheckItem({
  value,
  disabled,
  pending,
  name,
  label,
  description,
  aside,
}: {
  value: string;
  disabled: boolean;
  pending: boolean;
  name: string;
  label?: string;
  description?: string | null;
  aside?: ReactNode;
}) {
  const descriptionId = useId();
  const described = description !== undefined && description !== null;
  return (
    <MenuPrimitive.RadioItem
      value={value}
      disabled={disabled}
      closeOnClick={false}
      aria-label={label}
      aria-describedby={described ? descriptionId : undefined}
      className={cn(
        DROPDOWN_MENU_ROW,
        'pl-7',
        disabled && 'text-muted-foreground',
      )}
    >
      <span className={ROW_MARK}>
        {pending ? (
          <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <MenuPrimitive.RadioItemIndicator>
            <CheckIcon className="size-3.5" />
          </MenuPrimitive.RadioItemIndicator>
        )}
      </span>
      <span className="max-w-3/5 shrink-0 truncate">{name}</span>
      {described && (
        <span
          id={descriptionId}
          title={description}
          className="ml-auto min-w-0 truncate text-caption text-muted-foreground"
        >
          {description}
        </span>
      )}
      {aside != null && <span className="ml-auto shrink-0">{aside}</span>}
    </MenuPrimitive.RadioItem>
  );
}
