'use client';

import { LoaderCircle } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'use-intl';

import {
  describeApiError,
  isApiRequestError,
  startTimer,
  trackerApi,
} from '@overture-os/client';
import {
  LanguageSchema,
  LibraryErrorCode,
  threadPath,
  TRACKER_COMMENT_MAX_LENGTH,
  type ChipRecord,
  type TrackerTaskView,
} from '@overture-os/contracts';

import { AdminTextField, FormWarning } from '../../admin-form';
import { useAppPlatform, useLogger } from '../../app-platform';
import { Button } from '../../button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../dialog';
import { CAPTION } from '../../documents/form-parts';
import { FormError } from '../../form-feedback';
import { leaveTo } from '../../lib/shell/leave-to';
import { useShellServices } from '../../lib/shell/shell-services';
import { useConversationName } from '../../lib/shell/use-assistant';
import { failedText } from '../../server-text';
import { cn } from '../../utils';
import { AgentField } from '../library/agent-field';

export type DelegateDialogProps = {
  task: TrackerTaskView;
  /** The agents of «+» and `@` (`useChatAgents()`). */
  agents: readonly ChipRecord[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The delegation was taken; the dialog has closed by then. */
  onDelegated: () => void;
};

/**
 * TT-09 "Delegate to agent" (settings-form, dialog form; UXRD KD-6; Flow 2). The body mounts with the open dialog,
 * so every open starts from the agent of the last delegation — while «+» still lists it — or the chat agent.
 */
export function DelegateDialog({
  task,
  agents,
  open,
  onOpenChange,
  onDelegated,
}: DelegateDialogProps) {
  const t = useTranslations('tracker.dialog');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-140">
        <DialogHeader>
          <DialogTitle className="text-heading font-semibold">
            {t('title')}
          </DialogTitle>
        </DialogHeader>
        <DelegateForm
          task={task}
          agents={agents}
          onDelegated={() => {
            onOpenChange(false);
            onDelegated();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function DelegateForm({
  task,
  agents,
  onDelegated,
}: {
  task: TrackerTaskView;
  agents: readonly ChipRecord[];
  onDelegated: () => void;
}) {
  const t = useTranslations('tracker');
  const tCommon = useTranslations('common');
  const tAgent = useTranslations('common.agentField');
  const conversationName = useConversationName();
  const tErrors = useTranslations('errors');
  const logger = useLogger();
  const locale = LanguageSchema.parse(useLocale());
  const platform = useAppPlatform();
  const { leaveGuard } = useShellServices();
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [agentId, setAgentId] = useState<string | null>(() => {
    const last = task.conversations[0]?.agent?.id ?? null;
    return agents.some((agent) => agent.id === last) ? last : null;
  });
  const [note, setNote] = useState('');
  const [agentError, setAgentError] = useState<string | undefined>();
  const [formError, setFormError] = useState<ReactNode>(null);
  const [sending, setSending] = useState(false);
  /** Grows with every agent error shown, so focus moves to the field again. */
  const [errorsShown, setErrorsShown] = useState(0);
  const working = task.conversations.find(
    (conversation) => !conversation.deleted && conversation.state === 'working',
  );

  // Runs after the commit that enables the field again, so it can take focus.
  useEffect(() => {
    if (errorsShown === 0) return;
    formRef.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus();
  }, [errorsShown]);

  const agentName =
    agentId === null
      ? null
      : (agents.find((agent) => agent.id === agentId)?.name ?? null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setAgentError(undefined);
    setFormError(null);
    const trimmed = note.trim();
    const durationMs = startTimer();
    const fields = () => ({
      taskId: task.id,
      agentId,
      durationMs: durationMs(),
    });
    try {
      const { conversationId } = await trackerApi.delegate(task.id, {
        agentId,
        ...(trimmed === '' ? {} : { note: trimmed }),
        language: locale,
      });
      logger.info('tracker: delegated', { ...fields(), conversationId });
      toast.success(
        t('task.delegated', { agent: agentName ?? tAgent('chatAgent') }),
        {
          action: {
            label: t('task.openConversation'),
            // The notice outlives the page: another screen may hold unsaved changes by now.
            onClick: () =>
              leaveTo({
                platform,
                leaveGuard,
                address: threadPath(conversationId),
              }),
          },
        },
      );
      onDelegated();
    } catch (cause) {
      logger.warn('tracker: delegation refused', {
        ...fields(),
        ...describeApiError(cause),
      });
      setSending(false);
      // The chosen agent is one the user no longer may start.
      if (
        agentName !== null &&
        isApiRequestError(cause) &&
        cause.code === LibraryErrorCode.RECORD_NOT_FOUND
      ) {
        setAgentError(tErrors('agentUnavailable', { name: agentName }));
        setErrorsShown((count) => count + 1);
      } else setFormError(failedText(tErrors, 'delegate', cause));
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex min-h-0 flex-col gap-4"
    >
      <div className="-mx-4 min-h-0 overflow-y-auto px-4">
        <fieldset disabled={sending} className="flex min-w-0 flex-col gap-4">
          <AgentField
            id={`${id}-agent`}
            agents={agents}
            value={agentId}
            error={agentError}
            onChange={(next) => {
              setAgentId(next);
              setAgentError(undefined);
            }}
          />
          <AdminTextField
            id={`${id}-note`}
            multiline
            inputClassName="max-h-48 min-h-20"
            label={t('dialog.note')}
            optional={t('dialog.optional')}
            maxLength={TRACKER_COMMENT_MAX_LENGTH}
            value={note}
            error={undefined}
            onChange={setNote}
          />
          <p className={cn(CAPTION, 'text-muted-foreground')}>
            {t('dialog.hint')}
          </p>
          {working !== undefined && (
            <FormWarning>
              <p>
                {t('dialog.working', {
                  title: conversationName(working),
                })}
              </p>
            </FormWarning>
          )}
        </fieldset>
      </div>
      {formError !== null && <FormError>{formError}</FormError>}
      <DialogFooter className="md:justify-start">
        <Button type="submit" disabled={sending}>
          {sending && <LoaderCircle className="animate-spin" aria-hidden />}
          {t('dialog.submit')}
        </Button>
        <DialogClose
          render={<Button type="button" variant="outline" />}
          disabled={sending}
        >
          {tCommon('cancel')}
        </DialogClose>
      </DialogFooter>
    </form>
  );
}
