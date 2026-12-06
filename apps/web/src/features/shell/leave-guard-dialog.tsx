'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { LeaveGuardState } from '@/lib/shell/leave-guard';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * The one question before leaving unsaved changes, mounted once by the shell: it shows the open question of
 * `leaveGuard` and answers it. The focus starts on "Stay"; Esc answers the same. A library record is named
 * (UXRD MC-11; a new one without a name gets the text without it), access levels are counted (access-levels MC-37),
 * an instruction is named by its section (agent-guidance MC-9), a document by its title (document-coediting MC-3).
 */
export function LeaveGuardDialog() {
  const t = useTranslations('shell.leaveGuard');
  const { leaveGuard } = useShellServices();
  const question = useStore(leaveGuard, (state) => state.question);
  // The last question stays on screen while the dialog fades out after the answer.
  const [shown, setShown] = useState<LeaveGuardState['question']>(question);
  if (question !== null && question !== shown) setShown(question);
  const stayRef = useRef<HTMLButtonElement>(null);
  const body = (): string => {
    if (shown?.kind === 'access')
      return t('bodyAccess', { count: shown.changes });
    // MC-9 words an instruction's question as a record's, by the section's title.
    if (shown?.kind === 'instructions') return t('body', { name: shown.title });
    if (shown?.kind === 'document')
      return t('bodyDocument', { title: shown.title });
    const name = shown?.name.trim() ?? '';
    return name === '' ? t('bodyNew') : t('body', { name });
  };

  return (
    <AlertDialog
      open={question !== null}
      onOpenChange={(open) => {
        if (!open) leaveGuard.answer(false);
      }}
    >
      <AlertDialogContent initialFocus={stayRef}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {shown?.kind === 'document' ? t('titleDocument') : t('title')}
          </AlertDialogTitle>
          <AlertDialogDescription>{body()}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={stayRef} size="sm">
            {t('stay')}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => leaveGuard.answer(true)}
          >
            {shown?.kind === 'access'
              ? t('leaveAccess')
              : shown?.kind === 'document'
                ? t('leaveDocument')
                : t('leave')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
