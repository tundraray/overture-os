'use client';

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useTranslations } from 'use-intl';

import { describeApiError } from '@overture-os/client';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../alert-dialog';
import { useLogger } from '../../app-platform';

import { useShellServices } from './shell-services';

type DeleteThreadDialogProps = {
  open: boolean;
  /**
   * Server id of the thread: its agents decide the paragraph about them. Undefined for a thread promoted at the first
   * send that has no server id yet — it has no agents to read.
   */
  threadId: string | undefined;
  /** Title as the list shows it, "New chat" for an untitled thread. */
  threadTitle: string;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  /** Element focused once the dialog closes; an empty ref leaves focus to the caller (e.g. the route change). */
  finalFocus?: RefObject<HTMLElement | null>;
};

/**
 * Confirms deleting a thread; "Cancel" is the default action, Esc and a click outside cancel. A thread with agents adds
 * a paragraph about them; the last one says that its items stay in Space.
 */
export function DeleteThreadDialog({
  open,
  threadId,
  threadTitle,
  onConfirm,
  onOpenChange,
  finalFocus,
}: DeleteThreadDialogProps) {
  const logger = useLogger();
  const { apiClient } = useShellServices();
  const t = useTranslations('shell.deleteDialog');
  const cancelRef = useRef<HTMLButtonElement>(null);

  const [agents, setAgents] = useState<{ id: string; present: boolean } | null>(
    null,
  );

  const readAgents = useEffectEvent(async (id: string): Promise<boolean> => {
    try {
      return (await apiClient.getThreadAgents(id)).length > 0;
    } catch (error) {
      logger.warn('thread agents read failed', {
        ...describeApiError(error),
        threadId: id,
      });

      return false;
    }
  });

  useEffect(() => {
    if (!open || threadId === undefined) return;

    let current = true;

    void readAgents(threadId).then((present) => {
      if (current) setAgents({ id: threadId, present });
    });

    return () => {
      current = false;
    };
  }, [open, threadId]);

  return (
    <AlertDialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <AlertDialogContent
        initialFocus={cancelRef}
        finalFocus={finalFocus && (() => finalFocus.current ?? false)}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('title')}</AlertDialogTitle>
          <AlertDialogDescription
            render={<div />}
            className="flex flex-col gap-2 wrap-break-word"
          >
            <p>{t('description', { title: threadTitle })}</p>
            {agents && agents.id === threadId && agents.present && (
              <p>{t('agents')}</p>
            )}
            <p>{t('itemsStay', { count: 1 })}</p>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {t('confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
