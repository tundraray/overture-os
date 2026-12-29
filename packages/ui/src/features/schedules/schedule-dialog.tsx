'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useFormatter, useLocale, useTranslations } from 'use-intl';
import { LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  SCHEDULE_NAME_MAX_LENGTH,
  LanguageSchema,
  schedulePath,
  type ChipRecord,
  type ScheduleAccess,
  type ScheduleBody,
  type ScheduleTarget,
  type ScheduleView,
} from '@overture-os/contracts';
import {
  describeApiError,
  startTimer,
  schedulesApi,
} from '@overture-os/client';
import { Button } from '../../button';
import {
  Dialog,
  DIALOG_FOOTER,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../../dialog';
import { cn } from '../../utils';
import { Checkbox } from '../../checkbox';
import { useAppPlatform, useLogger } from '../../app-platform';
import { leaveTo } from '../../lib/shell/leave-to';
import { useShellServices } from '../../lib/shell/shell-services';
import { AdminRadioField, AdminTextField } from '../../admin-form';
import { CAPTION } from '../../documents/form-parts';
import { FormError } from '../../form-feedback';
import { FieldError } from '../../field';
import {
  checkRule,
  defaultRuleDraft,
  formatRunTime,
  isPastRefusal,
  ruleDraftOf,
  ScheduleRuleField,
  type RuleDraft,
  type RuleError,
} from '../../schedule-rule-field';
import { useChatAgents } from '../chat/thread/composer-actions';
import { AgentField } from '../library/agent-field';
import { describeSchedulesError } from './schedules-errors';

/**
 * SP-04: the schedule dialog (settings-form, dialog form, comfortable density), opened by the schedules pages; the
 * same form stands in a schedule's panel tab (feed-widgets KD-7). A new schedule starts empty, with the chat agent, the default rule, the browser's zone and "Read
 * only"; an edit starts from the saved schedule. The body mounts with the open dialog, so every open starts from
 * those values — and with the consent unticked (chat-scheduling KD-3, KD-5).
 */

export type ScheduleDialogMode =
  { kind: 'create' } | { kind: 'edit'; schedule: ScheduleView };

export type ScheduleDialogProps = {
  mode: ScheduleDialogMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The schedule as the server saved it; the dialog has closed by then. */
  onSaved: (schedule: ScheduleView) => void;
  /** Where focus goes on close when the dialog opened from a menu item, which unmounts with its menu. */
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
};

export function ScheduleDialog({
  mode,
  open,
  onOpenChange,
  onSaved,
  finalFocus,
}: ScheduleDialogProps) {
  const t = useTranslations('schedules.dialog');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        finalFocus={finalFocus}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-140"
      >
        <DialogHeader>
          <DialogTitle className="text-heading font-semibold">
            {t(mode.kind === 'edit' ? 'editTitle' : 'createTitle')}
          </DialogTitle>
        </DialogHeader>
        <ScheduleForm
          mode={mode}
          onSaved={(saved) => {
            onOpenChange(false);
            onSaved(saved);
          }}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

type Values = {
  name: string;
  instruction: string;
  /** `null` — the chat agent. */
  agentId: string | null;
  rule: RuleDraft;
  timeZone: string;
  target: ScheduleTarget;
  access: ScheduleAccess;
};

type FieldErrors = {
  instruction?: string;
  agent?: string;
  rule?: RuleError;
  target?: string;
};

/** Where the dialog stands: the conversation it answers in and its first values. */
type Start = {
  values: Values;
  conversation: ScheduleView['conversation'];
  /** The agent the dialog started with, kept as a choice even when the field no longer lists it. */
  agent: ChipRecord | null;
};

function startOf(mode: ScheduleDialogMode, now: Date): Start {
  if (mode.kind === 'create') {
    return {
      values: {
        name: '',
        instruction: '',
        agentId: null,
        rule: defaultRuleDraft(now),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        target: 'new_conversation',
        access: 'read',
      },
      conversation: null,
      agent: null,
    };
  }
  const { schedule } = mode;
  return {
    values: {
      name: schedule.name,
      instruction: schedule.instruction,
      agentId: schedule.agent?.id ?? null,
      rule: ruleDraftOf(schedule.rule, now),
      timeZone: schedule.timeZone,
      // A deleted conversation takes no replies, so the dialog opens on the only target that can be saved.
      target: schedule.conversation?.deleted
        ? 'new_conversation'
        : schedule.target,
      access: schedule.access,
    },
    conversation: schedule.conversation,
    agent: schedule.agent,
  };
}

/**
 * The schedule form with its own row of "Save" and "Cancel" (feed-widgets KD-7): the dialog passes its close, the
 * panel tab the tab's close; the checks, the consent and the save are the form's alone.
 */
export function ScheduleForm({
  mode,
  outdated = false,
  onSaved,
  onCancel,
}: {
  mode: ScheduleDialogMode;
  /** The schedule has changed since `mode` was read: saving would overwrite that change, so "Save" waits. */
  outdated?: boolean;
  onSaved: (schedule: ScheduleView) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('schedules');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const logger = useLogger();
  const tThread = useTranslations('shell.thread');
  const locale = LanguageSchema.parse(useLocale());
  const format = useFormatter();
  const platform = useAppPlatform();
  const { leaveGuard } = useShellServices();
  const id = useId();
  const chatAgents = useChatAgents();
  const [start] = useState(() => startOf(mode, new Date()));
  const [values, setValues] = useState(start.values);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<ReactNode>(null);
  const [saving, setSaving] = useState(false);
  /** The consent to "Full access": never ticked on open, cleared by every new choice of the access (AC-04.3). */
  const [consent, setConsent] = useState(false);
  /** Grows with every set of field errors shown, so focus moves to the first of them again. */
  const [errorsShown, setErrorsShown] = useState(0);
  /** The reply conversation was deleted while the dialog was open: the server refused it on save. */
  const [conversationGone, setConversationGone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const consentRef = useRef<HTMLButtonElement>(null);

  // Runs after the commit that enables the fields again, so the field can take focus. The radio group carries no
  // invalid mark of its own, so its error focuses the chosen radio.
  useEffect(() => {
    if (errorsShown === 0) return;
    (
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      targetRef.current?.querySelector<HTMLElement>('[data-checked]')
    )?.focus();
  }, [errorsShown]);

  const agents = agentChoices(
    chatAgents.map((agent) => agent.chip),
    start.agent,
  );
  const agentName =
    agents.find((agent) => agent.id === values.agentId)?.name ?? null;
  const conversation = start.conversation;
  // SP-04: the schedule's own conversation is a choice while it is there; a new schedule has none.
  const replyConversation =
    conversation === null || conversation.deleted || conversationGone
      ? null
      : conversation;
  /** KD-3: "Full access" without the consent ticked holds the save. */
  const consentMissing = values.access === 'full' && !consent;

  const set = <Key extends keyof Values>(
    key: Key,
    value: Values[Key],
  ): void => {
    setValues((current) => ({ ...current, [key]: value }));
    const field = key === 'agentId' ? 'agent' : key;
    setErrors((shown) => ({ ...shown, [field]: undefined }));
  };

  const showErrors = (shown: FieldErrors): void => {
    setErrors(shown);
    setErrorsShown((count) => count + 1);
  };

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving || outdated) return;
    if (consentMissing) {
      consentRef.current?.focus();
      return;
    }
    setFormError(null);
    const checked = checkRule(values.rule);
    const instruction = values.instruction.trim();
    const found: FieldErrors = {
      ...(instruction === '' ? { instruction: t('errors.instruction') } : {}),
      ...('error' in checked ? { rule: checked.error } : {}),
    };
    if (!('rule' in checked) || Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }
    const body: ScheduleBody = {
      name: values.name.trim(),
      instruction,
      agentId: values.agentId,
      rule: checked.rule,
      timeZone: values.timeZone,
      target: values.target,
      conversationId: conversation?.id ?? null,
      language: locale,
      access: values.access,
      // Only the ticked consent reaches here with `full`: `consentMissing` returned above.
      ...(values.access === 'full' ? { consent: true } : {}),
    };
    setErrors({});
    setSaving(true);
    const durationMs = startTimer();
    try {
      const saved =
        mode.kind === 'create'
          ? await schedulesApi.create(body)
          : await schedulesApi.update(mode.schedule.id, body);
      logger.info(
        `schedules: ${mode.kind === 'create' ? 'created' : 'saved'}`,
        { scheduleId: saved.id, durationMs: durationMs() },
      );
      notifySaved(saved);
      onSaved(saved);
    } catch (cause) {
      logger.warn('schedules: save refused', {
        scheduleId: mode.kind === 'edit' ? mode.schedule.id : null,
        durationMs: durationMs(),
        ...describeApiError(cause),
      });
      setSaving(false);
      if (isPastRefusal(body.rule, cause)) {
        showErrors({ rule: 'past' });
        return;
      }
      const refusal = describeSchedulesError(tErrors, cause, {
        where: 'dialog',
        agentName,
      });
      if (refusal.place === 'agent') showErrors({ agent: refusal.text });
      else if (refusal.place === 'target') {
        setConversationGone(true);
        setValues((current) => ({ ...current, target: 'new_conversation' }));
        showErrors({ target: refusal.text });
      } else setFormError(refusal.text);
    }
  }

  /** MC-5: a new schedule names its next run and opens from the notice; an edit says it was saved. */
  function notifySaved(saved: ScheduleView): void {
    if (mode.kind === 'edit' || saved.nextRunAt === null) {
      toast.success(t('dialog.saved'));
      return;
    }
    toast.success(
      t('dialog.created', {
        at: formatRunTime(format, saved.nextRunAt, saved.timeZone),
      }),
      {
        action: {
          label: t('dialog.open'),
          // The notice outlives the page: another screen may hold unsaved changes by now.
          onClick: () =>
            leaveTo({ platform, leaveGuard, address: schedulePath(saved.id) }),
        },
      },
    );
  }

  const fieldId = (key: string): string => `${id}-${key}`;
  const consentHintId = fieldId('consent-hint');

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex min-h-0 flex-col gap-4"
    >
      {/* The body scrolls in a div: a fieldset as the scroll container does not clip its content in the browser,
          so the fields slid under the footer. */}
      <div className="-mx-4 min-h-0 overflow-y-auto px-4">
        {/* A disabled fieldset disables every native field and button inside while the request runs. */}
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4">
          <AdminTextField
            id={fieldId('name')}
            label={t('dialog.name')}
            optional={t('dialog.optional')}
            hint={t('dialog.nameHint')}
            maxLength={SCHEDULE_NAME_MAX_LENGTH}
            value={values.name}
            error={undefined}
            onChange={(name) => set('name', name)}
          />
          <AdminTextField
            id={fieldId('instruction')}
            multiline
            inputClassName="max-h-48 min-h-20"
            label={t('dialog.instruction')}
            hint={t('dialog.instructionHint')}
            maxLength={CHAT_MESSAGE_MAX_LENGTH}
            value={values.instruction}
            error={errors.instruction}
            onChange={(instruction) => set('instruction', instruction)}
          />
          <AgentField
            id={fieldId('agent')}
            agents={agents}
            value={values.agentId}
            error={errors.agent}
            onChange={(agentId) => set('agentId', agentId)}
          />
          <ScheduleRuleField
            draft={values.rule}
            onChange={(rule) => set('rule', rule)}
            timeZone={values.timeZone}
            onTimeZoneChange={(timeZone) => set('timeZone', timeZone)}
            error={errors.rule ?? null}
            disabled={saving}
          />
          <div ref={targetRef} className="flex flex-col gap-1.5">
            <AdminRadioField
              label={t('dialog.target')}
              value={values.target}
              onChange={(target) => set('target', target)}
              options={[
                {
                  value: 'new_conversation',
                  label: t('dialog.newConversation'),
                  hint: t(
                    replyConversation === null
                      ? 'dialog.onlyNewConversationHint'
                      : 'dialog.newConversationHint',
                  ),
                  disabled: saving,
                },
                ...(replyConversation === null
                  ? []
                  : [
                      {
                        value: 'this_conversation' as const,
                        label: t('dialog.namedConversation', {
                          title:
                            replyConversation.title.trim() === ''
                              ? tThread('untitled')
                              : replyConversation.title,
                        }),
                        hint: t('dialog.thisConversationHint'),
                        disabled: saving,
                      },
                    ]),
              ]}
            />
            <FieldError className={CAPTION}>{errors.target}</FieldError>
          </div>
          <AdminRadioField
            label={t('dialog.access.label')}
            value={values.access}
            onChange={(access) => {
              set('access', access);
              setConsent(false);
            }}
            options={(['read', 'full'] as const).map((access) => ({
              value: access,
              label: t(`dialog.access.${access}`),
              hint: t(`dialog.access.${access}Hint`),
              disabled: saving,
            }))}
          />
          {values.access === 'full' && (
            <label className="flex animate-in items-start gap-2 rounded-md border border-border bg-card p-2 text-ui text-foreground fade-in-0 duration-(--duration-fast)">
              <Checkbox
                ref={consentRef}
                checked={consent}
                onCheckedChange={setConsent}
                disabled={saving}
                className="mt-0.5 touch:after:-inset-3.5"
              />
              <span>{t('dialog.access.consent')}</span>
            </label>
          )}
        </fieldset>
      </div>
      {formError !== null && <FormError>{formError}</FormError>}
      {consentMissing && (
        <p id={consentHintId} className={cn(CAPTION, 'text-muted-foreground')}>
          {t('dialog.access.consentHint')}
        </p>
      )}
      <div className={cn(DIALOG_FOOTER, 'md:justify-start')}>
        <Button
          type="submit"
          className="aria-disabled:opacity-50"
          disabled={saving || outdated}
          aria-disabled={consentMissing || undefined}
          aria-describedby={consentMissing ? consentHintId : undefined}
        >
          {saving && <LoaderCircle className="animate-spin" aria-hidden />}
          {saving
            ? tCommon('saving')
            : t(mode.kind === 'edit' ? 'dialog.save' : 'dialog.create')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onCancel}
        >
          {tCommon('cancel')}
        </Button>
      </div>
    </form>
  );
}

/** The agents of «+» by name, with the dialog's starting agent kept when the field no longer lists it. */
function agentChoices(
  usable: readonly ChipRecord[],
  started: ChipRecord | null,
): ChipRecord[] {
  const known =
    started === null || usable.some((agent) => agent.id === started.id);
  return known ? [...usable] : [...usable, started];
}
