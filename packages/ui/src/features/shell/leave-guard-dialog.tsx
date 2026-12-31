'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../alert-dialog';
import { Button } from '../../button';
import type { LeaveGuardState } from '../../documents/leave-guard';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * The one question before leaving unsaved changes, mounted once by the shell: it shows the open question of
 * `leaveGuard` and answers it. The focus starts on "Stay"; Esc answers the same. A library record is named (a new one
 * without a name gets the text without it), access levels are counted, an instruction is named by its section, a
 * document by its title.
 */
export function LeaveGuardDialog() {
  const { leaveGuard } = useShellServices();
  const t = useTranslations('shell.leaveGuard');
  const question = useStore(leaveGuard, (state) => state.question);
  // The last question stays on screen while the dialog fades out after the answer.
  const [shown, setShown] = useState<LeaveGuardState['question']>(question);
  if (question !== null && question !== shown) setShown(question);

  const stayRef = useRef<HTMLButtonElement>(null);

  const body = (): string => {
    if (shown?.kind === 'access') {
      return t('bodyAccess', { count: shown.changes });
    }
    // An instruction's question reads as a record's, by the section's title.
    if (shown?.kind === 'instructions') return t('body', { name: shown.title });
    if (shown?.kind === 'document') {
      return t('bodyDocument', { title: shown.title });
    }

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
