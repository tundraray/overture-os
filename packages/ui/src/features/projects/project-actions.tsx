'use client';

import { MoreHorizontalIcon, ShareIcon } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { projectsApi, projectSidebarOf } from '@overture-os/client';

import { Button } from '../../button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../dropdown-menu';
import { FormNote } from '../../form-feedback';
import { useSidebar } from '../../sidebar';
import { ItemAudienceDialog } from '../library/item-audience-dialog';

/** The project's actions in its header: only the owner opens it to colleagues and renames it; the marks are anyone's. */
export function ProjectActions({
  id,
  name,
  own,
  menuRef,
  onRename,
}: {
  id: string;
  name: string;
  /** The user owns the project. */
  own: boolean;
  /** The button of the menu: it takes the focus back once the name's field closes. */
  menuRef: RefObject<HTMLButtonElement | null>;
  onRename: () => void;
}) {
  const t = useTranslations('projects');
  const [sharing, setSharing] = useState(false);
  // Below 768 px the sidebar is a shelf: nothing to mark, so a colleague has no menu.
  const { isMobile } = useSidebar();
  return (
    <>
      {own && (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 max-md:size-8 max-md:px-0 max-md:touch:size-10"
          onClick={() => setSharing(true)}
        >
          <ShareIcon aria-hidden className="md:hidden" />
          <span className="max-md:sr-only">{t('share')}</span>
        </Button>
      )}
      {(own || !isMobile) && (
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={menuRef}
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label={t('actions', { name })}
              />
            }
          >
            <MoreHorizontalIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-40">
            {own && (
              <DropdownMenuItem onClick={onRename}>
                {t('rename')}
              </DropdownMenuItem>
            )}
            {own && !isMobile && <DropdownMenuSeparator />}
            {!isMobile && <SidebarMarks />}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {own && (
        <ItemAudienceDialog
          item={{
            kind: 'project',
            id,
            title: name,
            read: () => projectsApi.shares(id),
            save: (body) => projectsApi.saveShares(id, body),
          }}
          note={<FormNote>{t('shareConsequence')}</FormNote>}
          open={sharing}
          onOpenChange={setSharing}
        />
      )}
    </>
  );
}

/** Which settings of the sidebar the project keeps the same on the user's computers. */
function SidebarMarks() {
  const t = useTranslations('projects.marks');
  const { settings } = useSidebar();
  const { marked } = useStore(settings, projectSidebarOf);
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t('title')}</DropdownMenuLabel>
      <DropdownMenuCheckboxItem
        checked={marked.sidebarWidth !== undefined}
        onCheckedChange={(on) => settings.mark('sidebarWidth', on)}
      >
        {t('width')}
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        checked={marked.sidebarOpen !== undefined}
        onCheckedChange={(on) => settings.mark('sidebarOpen', on)}
      >
        {t('open')}
      </DropdownMenuCheckboxItem>
    </DropdownMenuGroup>
  );
}
