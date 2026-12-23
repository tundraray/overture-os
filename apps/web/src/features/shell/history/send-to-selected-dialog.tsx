'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { LoaderCircleIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { CHAT_MESSAGE_MAX_LENGTH } from '@overture-os/contracts';
import { FormError, FormNote } from '@/components/admin-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { useIsMobile } from '@/hooks/use-mobile';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { SELECTED_TARGET } from '@/lib/shell/composer-seed';
import { noteThreadMessageAccepted } from '@/lib/shell/message-accepted';
import { useShellServices } from '@/lib/shell/shell-services';
import { startTimer } from '@/lib/timer';
import { useApplePlatform } from '../use-global-shortcuts';
import type { MessageRecipients } from './message-recipients';
import {
  isAccepted,
  RecipientRows,
  type AnsweredRecipient,
  type Recipient,
} from './recipient-rows';

/** While editing the text lives in the saved draft; from the first send on it stays as it was sent. */
type Stage =
  | { kind: 'editing'; rows: readonly Recipient[] }
  | {
      kind: 'sending';
      text: string;
      /** On a repeat the rows keep their previous outcome until the new one comes. */
      rows: readonly (Recipient | AnsweredRecipient)[];
    }
  | { kind: 'refused'; text: string; rows: readonly AnsweredRecipient[] };

export type SendToSelectedDialogProps = {
  /** Taken when the dialog was opened; later changes of the list do not touch it. */
  selected: MessageRecipients;
  /** The dialog is closing after a send. */
  onSent: () => void;
  /** The dialog has closed and may be unmounted. */
  onClosed: () => void;
  /** Where focus goes once the dialog closes; `recipientIds` are the rows of the list it was sending to. */
  finalFocus: (recipientIds: readonly string[]) => HTMLElement | null;
};

/**
 * One text sent to every selected conversation as an ordinary message, all requests at once. The dialog opens as it
 * mounts and closes itself once every conversation has the message; otherwise it stays with the reasons and sends again
 * only to those that refused.
 */
export function SendToSelectedDialog({
  selected,
  onSent,
  onClosed,
  finalFocus,
}: SendToSelectedDialogProps) {
  const t = useTranslations('shell.thread');
  const tCommon = useTranslations('common');
  const services = useShellServices();
  const { apiClient, composerSeed } = services;
  const isMobile = useIsMobile();
  const apple = useApplePlatform();
  const id = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(true);
  const [stage, setStage] = useState<Stage>(() => ({
    kind: 'editing',
    rows: selected.recipients.map((recipient) => ({
      ...recipient,
      sendKey: crypto.randomUUID(),
    })),
  }));
  const draft = useStore(
    composerSeed,
    (state) => state.typed.get(SELECTED_TARGET) ?? '',
  );
  // The list is drawn anew when the window crosses the narrow width, and the dialog goes with it while its requests run.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const { rows } = stage;
  const editing = stage.kind === 'editing';
  const sending = stage.kind === 'sending';
  const text = editing ? draft : stage.text;
  const blank = text.trim() === '';
  const refusedCount = rows.filter((row) => !isAccepted(row)).length;

  const sendTo = async (
    row: Recipient,
    message: string,
  ): Promise<AnsweredRecipient> => {
    try {
      await apiClient.sendThreadMessage(row.remoteId, message, row.sendKey);
    } catch (cause) {
      const failure = describeApiError(cause);
      const fields = { threadId: row.remoteId, ...failure };
      const { status } = failure;
      if (status !== undefined && status >= 400 && status < 500)
        logger.info(
          '[web-shell] message to a selected conversation refused',
          fields,
        );
      else
        logger.warn(
          '[web-shell] message to a selected conversation failed',
          fields,
        );
      return { ...row, refusal: { cause } };
    }
    noteThreadMessageAccepted(services, row.id);
    return { ...row, refusal: null };
  };

  const send = async (): Promise<void> => {
    const message = text.trim();
    const targets = rows.filter((row) => !isAccepted(row));
    const durationMs = startTimer();
    setStage({ kind: 'sending', text: message, rows });
    const answered = await Promise.all(
      rows.map((row) => (isAccepted(row) ? row : sendTo(row, message))),
    );
    const failed = answered.filter((row) => !isAccepted(row)).length;
    logger.info('[web-shell] selection action done', {
      action: 'sendMessage',
      count: targets.length,
      threadIds: targets.map((row) => row.remoteId),
      failed,
      durationMs: durationMs(),
    });
    if (failed < answered.length) composerSeed.type(SELECTED_TARGET, '');
    if (failed === 0) {
      toast.success(t('send.delivered', { count: answered.length }));
      setOpen(false);
      onSent();
    } else if (mounted.current)
      setStage({ kind: 'refused', text: message, rows: answered });
    else
      toast.error(t('send.failed', { count: failed, total: answered.length }));
  };

  const sendByKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (editing && !blank) void send();
  };

  const remove = (rowId: string): void => {
    const left = rows.filter((row) => row.id !== rowId);
    setStage({ kind: 'editing', rows: left });
    // The last recipient has no "✕" to take focus.
    if (left.length === 1) fieldRef.current?.focus();
  };

  const close = (): void => {
    if (sending) return;
    setOpen(false);
    if (!editing) onSent();
  };

  const focusField = (): HTMLElement | null => {
    const field = fieldRef.current;
    field?.setSelectionRange(field.value.length, field.value.length);
    return field;
  };

  /** What a screen reader hears of a change that moves no focus. */
  const spoken = sending
    ? t('send.sending')
    : editing && rows.length < selected.recipients.length
      ? t('send.recipientsLeft', { count: rows.length })
      : '';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed();
      }}
    >
      <DialogContent
        size="wide"
        className="flex max-h-[calc(100dvh-2rem)] flex-col"
        closeDisabled={sending}
        initialFocus={focusField}
        finalFocus={() => finalFocus(rows.map((row) => row.id))}
      >
        <DialogHeader>
          <DialogTitle>{t('selection.sendMessage')}</DialogTitle>
        </DialogHeader>
        <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4">
          <Field className="gap-2">
            <FieldLabel
              htmlFor={`${id}-text`}
              className="font-medium text-foreground"
            >
              {t('send.text')}
            </FieldLabel>
            <Textarea
              ref={fieldRef}
              id={`${id}-text`}
              aria-describedby={isMobile ? undefined : `${id}-keys`}
              className="max-h-48 min-h-20"
              maxLength={CHAT_MESSAGE_MAX_LENGTH}
              readOnly={!editing}
              value={text}
              onChange={(event) =>
                composerSeed.type(SELECTED_TARGET, event.target.value)
              }
              onKeyDown={sendByKey}
            />
            {!isMobile && (
              <FieldDescription
                id={`${id}-keys`}
                className="-mt-1 text-caption text-muted-foreground"
              >
                {t('send.keys', { modifier: apple ? '⌘' : 'Ctrl' })}
              </FieldDescription>
            )}
          </Field>
          <div className="flex flex-col gap-1">
            <p id={`${id}-recipients`} className="text-ui font-medium">
              {t('send.recipients', { count: rows.length })}
            </p>
            <RecipientRows
              labelId={`${id}-recipients`}
              rows={rows}
              onRemove={editing && rows.length > 1 ? remove : null}
            />
            {selected.trainings > 0 && (
              <FormNote>
                {t('send.trainings', { count: selected.trainings })}
              </FormNote>
            )}
          </div>
        </div>
        <p role="status" className="sr-only">
          {spoken}
        </p>
        {stage.kind === 'refused' ? (
          <FormError>
            {t('send.failed', { count: refusedCount, total: rows.length })}
          </FormError>
        ) : (
          <FormNote>{t('send.quota')}</FormNote>
        )}
        {/* The main button comes first at every width. */}
        <DialogFooter className="flex-col md:justify-start">
          <Button
            className="aria-disabled:opacity-50"
            disabled={sending || blank}
            // The pressed button keeps focus while the requests run.
            focusableWhenDisabled
            onClick={() => void send()}
          >
            {sending && (
              <LoaderCircleIcon className="animate-spin" aria-hidden />
            )}
            {sending
              ? t('send.sending')
              : t(editing ? 'send.submit' : 'send.retry')}
          </Button>
          <DialogClose render={<Button variant="outline" />} disabled={sending}>
            {tCommon(stage.kind === 'refused' ? 'close' : 'cancel')}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
