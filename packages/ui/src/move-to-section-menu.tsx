'use client';

import { FolderInputIcon, FolderMinusIcon, FolderPlusIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { ThreadPlaceRequest } from '@overture-os/contracts';

import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  MENU_ROW,
} from './dropdown-menu';
import { useMediaQuery } from './use-media-query';

/** The row's place in the list and what its menu does with it (history-organisation HO-03). */
export type RowPlace = {
  pinned: boolean;
  /** The section the conversation lies in; `null` — pinned or in the date groups. */
  sectionId: string | null;
  /** The user's sections in his order: the choices of "Move to section". */
  sections: readonly { id: string; name: string }[];
  /** "Pin", "Unpin", a section, "Remove from section": the list saves the place. */
  onPlace: (request: ThreadPlaceRequest) => void;
  /** "New section": the list opens the new section's field for this conversation. */
  onNewSection: () => void;
};

/**
 * HO-03 "Move to section": the sections in their order with the current one checked, then under a line "New section"
 * and, for a conversation in a section, "Remove from section". Opens like "Notifications" beside the menu from 640 px.
 */
export function MoveToSectionMenu({
  place,
  onNewSection,
}: {
  place: RowPlace;
  onNewSection: () => void;
}) {
  const t = useTranslations('shell.thread');
  const wide = useMediaQuery('(min-width: 640px)');
  const { sections, sectionId, onPlace } = place;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={MENU_ROW}>
        <FolderInputIcon aria-hidden />
        {t('moveToSection')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        side={wide ? 'right' : 'top'}
        align={wide ? 'start' : 'end'}
        className="max-w-72 min-w-48"
      >
        {sections.length > 0 && (
          <>
            <DropdownMenuRadioGroup
              value={sectionId ?? ''}
              onValueChange={(value: unknown) => {
                const chosen = sections.find((section) => section.id === value);
                if (chosen !== undefined)
                  onPlace({ place: 'section', sectionId: chosen.id });
              }}
            >
              {sections.map((section) => (
                <DropdownMenuRadioItem
                  key={section.id}
                  value={section.id}
                  closeOnClick
                  className={MENU_ROW}
                >
                  <span className="truncate">{section.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem className={MENU_ROW} onClick={onNewSection}>
          <FolderPlusIcon aria-hidden />
          {t('newSection')}
        </DropdownMenuItem>
        {sectionId !== null && (
          <DropdownMenuItem
            className={MENU_ROW}
            onClick={() => onPlace({ place: 'dates' })}
          >
            <FolderMinusIcon aria-hidden />
            {t('removeFromSection')}
          </DropdownMenuItem>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
