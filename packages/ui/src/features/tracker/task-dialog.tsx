'use client';

import {
  BotIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  describeApiError,
  isApiRequestError,
  startTimer,
  trackerApi,
} from '@overture-os/client';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  TrackerErrorCodeSchema,
  type TrackerAccess,
  type TrackerTaskCreateBody,
  type TrackerTaskPatchBody,
  type TrackerTaskView,
  type TrackerWhen,
} from '@overture-os/contracts';

import { AdminSelectField, AdminTextField } from '../../admin-form';
import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '../../collapsible-root';
import { RECORD_KIND_ICON } from '../../composer-records';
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
import { Label } from '../../label';
import { useShellServices } from '../../lib/shell/shell-services';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { sendRefusalText } from '../../send-refusal';
import { failedText } from '../../server-text';
import { Switch } from '../../switch';
import { cn } from '../../utils';
import { useChatAgents } from '../chat/thread/composer-actions';

import { AccessField } from './access-field';
import {
  checkTime,
  defaultTimeDraft,
  hasTime,
  isRepeating,
  RULE_KINDS,
  timeDraftOf,
  timeRefusal,
  TimeRuleField,
  TimeZoneField,
  type TimeDraft,
  type TimeError,
  type TimeKind,
} from './time-rule-field';

type TaskDialogProps = {
  /** The task to edit; `null` — a new one. */
  task: TrackerTaskView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The task is created or changed, or an edited one turned out to be deleted; the dialog has closed by then. */
  onSaved: (id: string) => void;
};

/** The dialog of a new task and of a change of one; every opening starts from the task's values at that moment. */
export function TaskDialog({
  task,
  open,
  onOpenChange,
  onSaved,
}: TaskDialogProps) {
  const t = useTranslations('tracker.form');
  /** A created task takes the focus to its title, so the closing dialog leaves it alone. */
  const created = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        created.current = false;
        onOpenChange(next);
      }}
    >
      <DialogContent
        finalFocus={() => !created.current}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-140"
      >
        <DialogHeader>
          <DialogTitle>
            {t(task === null ? 'createTitle' : 'editTitle')}
          </DialogTitle>
        </DialogHeader>
        <TaskForm
          task={task}
          onClose={() => onOpenChange(false)}
          onSaved={(id) => {
            created.current = task === null;
            onOpenChange(false);
            onSaved(id);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

type Draft = {
  instruction: string;
  /** `null` — the chat agent. */
  agentId: string | null;
  time: TimeDraft;
  newChatPerRun: boolean;
  access: TrackerAccess;
  /** The runs answer in the chat the user chose, not in the task's own one. */
  inChosenChat: boolean;
};

type Errors = { instruction?: string; agent?: string; time?: TimeError };

function draftOf(task: TrackerTaskView | null, now: Date): Draft {
  if (task === null) {
    return {
      instruction: '',
      agentId: null,
      time: defaultTimeDraft(now),
      newChatPerRun: false,
      access: 'read',
      inChosenChat: false,
    };
  }

  const { conversation } = task;
  return {
    instruction: task.instruction,
    agentId: task.agent?.id ?? null,
    time: timeDraftOf(task.when, now),
    newChatPerRun: task.newChatPerRun,
    access: task.access,
    // A deleted chat takes no answers: the task's own one is the only choice left.
    inChosenChat:
      conversation !== null && !conversation.own && !conversation.deleted,
  };
}

const sameTime = (a: TimeDraft, b: TimeDraft): boolean =>
  JSON.stringify(checkTime(a)) === JSON.stringify(checkTime(b));

const createBody = (
  draft: Draft,
  when: TrackerWhen | null,
): TrackerTaskCreateBody => {
  const { instruction, agentId, access, newChatPerRun } = draft;
  if (when === null) return { instruction, agentId, when };

  return {
    instruction,
    agentId,
    when,
    newChatPerRun: isRepeating(draft.time.kind) && newChatPerRun,
    access,
    consent: access === 'full',
  };
};

/** Only the fields the user changed; the ones out of sight keep what is saved. */
function changesOf(
  task: TrackerTaskView,
  start: Draft,
  draft: Draft,
  when: TrackerWhen | null,
): TrackerTaskPatchBody {
  const { instruction, agentId, access, newChatPerRun } = draft;
  const { kind } = draft.time;
  const answersInChosen = task.conversation !== null && !task.conversation.own;
  return {
    ...(instruction !== start.instruction.trim() && { instruction }),
    ...(agentId !== start.agentId && { agentId }),
    ...(when !== null && !sameTime(start.time, draft.time) && { when }),
    ...(isRepeating(kind) &&
      newChatPerRun !== start.newChatPerRun && { newChatPerRun }),
    ...(hasTime(kind) &&
      access !== start.access && { access, consent: access === 'full' }),
    ...(answersInChosen && !draft.inChosenChat && { conversationId: null }),
  };
}

/** `now` is offered to a new task, `none` to a saved one that has no time. */
const kindsOf = (task: TrackerTaskView | null): readonly TimeKind[] => {
  if (task === null) return ['now', ...RULE_KINDS];

  return task.when === null ? ['none', ...RULE_KINDS] : RULE_KINDS;
};

function TaskForm({
  task,
  onClose,
  onSaved,
}: {
  task: TrackerTaskView | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations('tracker');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const logger = useLogger();
  const followUp = useFollowUp();
  const id = useId();
  const consentHintId = `${id}-consent-hint`;
  const [opened] = useState(() => ({ task, draft: draftOf(task, new Date()) }));
  const start = opened.draft;
  const [draft, setDraft] = useState(start);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<ReactNode>(null);
  const [saving, setSaving] = useState(false);

  const chosenChat =
    opened.task?.conversation?.own === false ? opened.task.conversation : null;

  // A deleted chat is what the user came to change, so its field is in sight.
  const [moreOpen, setMoreOpen] = useState(chosenChat?.deleted === true);
  /** Grows with every refusal at a field, so focus moves to the first of them again. */
  const [refusals, setRefusals] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const consentRef = useRef<HTMLButtonElement>(null);
  const agents = useAgentChoices(opened.task);

  // Runs after the commit that enables the fields and unfolds the rare ones, so the field can take focus.
  useEffect(() => {
    if (refusals === 0) return;

    const invalid = formRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );

    (invalid ?? consentRef.current)?.focus();
  }, [refusals]);

  const { kind } = draft.time;
  const granted = start.access === 'full';

  const consentMissing =
    hasTime(kind) && draft.access === 'full' && !granted && !consent;

  const set = (changed: Partial<Draft>): void =>
    setDraft((current) => ({ ...current, ...changed }));

  const setTime = (time: TimeDraft): void => {
    set({ time });
    setErrors((shown) => ({ ...shown, time: undefined }));
  };

  const refuse = (shown: Errors): void => {
    setErrors(shown);

    if (
      shown.agent !== undefined ||
      shown.time === 'unknownZone' ||
      consentMissing
    ) {
      setMoreOpen(true);
    }

    setRefusals((count) => count + 1);
  };

  const showRefusal = (cause: unknown): void => {
    const time = timeRefusal(cause, kind);
    const agent = agents.find((choice) => choice.id === draft.agentId);
    if (time !== null) {
      refuse({ time });
    } else if (
      agent !== undefined &&
      isApiRequestError(cause) &&
      cause.code === TrackerErrorCodeSchema.enum.RECORD_NOT_FOUND
    ) {
      refuse({ agent: t('form.agentUnavailable', { name: agent.name }) });
    } else {
      setFormError(
        sendRefusalText(tErrors, cause, { where: 'first_message' }) ??
          failedText(tErrors, 'save', cause),
      );
    }
  };

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;

    setFormError(null);
    const instruction = draft.instruction.trim();
    const checked = checkTime(draft.time);
    if (instruction === '' || 'error' in checked || consentMissing) {
      refuse({
        ...(instruction === '' && {
          instruction: t('form.instructionRequired'),
        }),
        ...('error' in checked && { time: checked.error }),
      });

      return;
    }

    const saved = { ...draft, instruction };
    const { when } = checked;

    const patch =
      opened.task === null ? null : changesOf(opened.task, start, saved, when);

    if (patch !== null && Object.keys(patch).length === 0) {
      onClose();
      return;
    }

    setErrors({});
    setSaving(true);
    const durationMs = startTimer();

    const fields = () => ({
      taskId: opened.task?.id ?? null,
      changed: patch === null ? null : Object.keys(patch),
      kind,
      durationMs: durationMs(),
    });

    try {
      const { id: taskId } =
        opened.task === null || patch === null
          ? await trackerApi.create(createBody(saved, when))
          : await trackerApi.change(opened.task.id, patch);

      logger.info(
        opened.task === null
          ? 'tracker: task created'
          : 'tracker: task changed',
        { ...fields(), taskId },
      );

      followUp(() => onSaved(taskId));
    } catch (cause) {
      logger.warn('tracker: save refused', {
        ...fields(),
        ...describeApiError(cause),
      });

      const deletedId =
        isApiRequestError(cause) &&
        cause.code === TrackerErrorCodeSchema.enum.TRACKER_TASK_NOT_FOUND
          ? opened.task?.id
          : undefined;

      if (deletedId !== undefined) {
        followUp(() => onSaved(deletedId));
        return;
      }

      setSaving(false);
      showRefusal(cause);
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex min-h-0 flex-col gap-4"
    >
      {/* The scroll container is a div: a fieldset does not clip its content. */}
      <div className="-mx-4 min-h-0 overflow-y-auto px-4">
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4">
          <AdminTextField
            id={`${id}-instruction`}
            multiline
            inputClassName="max-h-48 min-h-20"
            label={t('form.instruction')}
            maxLength={CHAT_MESSAGE_MAX_LENGTH}
            value={draft.instruction}
            error={errors.instruction}
            onChange={(instruction) => {
              set({ instruction });
              setErrors((shown) => ({ ...shown, instruction: undefined }));
            }}
          />
          <TimeRuleField
            draft={draft.time}
            onChange={setTime}
            kinds={kindsOf(opened.task)}
            saved={
              opened.task !== null && sameTime(start.time, draft.time)
                ? opened.task
                : null
            }
            error={errors.time ?? null}
            disabled={saving}
          />
          <CollapsibleRoot open={moreOpen} onOpenChange={setMoreOpen}>
            <CollapsibleTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="group/more -ml-3 text-ui font-normal text-muted-foreground aria-expanded:bg-transparent"
                />
              }
            >
              {t('form.more')}
              <ChevronDownIcon
                aria-hidden
                className="size-3.5 transition-transform duration-(--duration-fast) group-data-panel-open/more:rotate-180"
              />
            </CollapsibleTrigger>
            <CollapsibleContent className="-mx-1 overflow-hidden px-1 [--tw-duration:var(--duration-normal)] data-closed:animate-collapsible-up data-open:animate-collapsible-down motion-reduce:animate-none">
              <div className="flex flex-col gap-4 pt-2 pb-1">
                <AgentField
                  id={`${id}-agent`}
                  agents={agents}
                  value={draft.agentId}
                  onChange={(agentId) => {
                    set({ agentId });
                    setErrors((shown) => ({ ...shown, agent: undefined }));
                  }}
                  error={errors.agent}
                  disabled={saving}
                />
                {hasTime(kind) && (
                  <TimeZoneField
                    value={draft.time.timeZone}
                    onChange={(timeZone) =>
                      setTime({ ...draft.time, timeZone })
                    }
                    error={
                      errors.time === 'unknownZone'
                        ? t('timeErrors.unknownZone')
                        : undefined
                    }
                    disabled={saving}
                  />
                )}
                {chosenChat !== null && (
                  <ReplyField
                    id={`${id}-reply`}
                    chat={chosenChat}
                    inChosenChat={draft.inChosenChat}
                    onChange={(inChosenChat) => set({ inChosenChat })}
                    disabled={saving}
                  />
                )}
                {chosenChat === null && isRepeating(kind) && (
                  <Label className="flex justify-between gap-2 text-ui font-medium text-foreground touch:min-h-10">
                    {t('form.newChatPerRun')}
                    <Switch
                      checked={draft.newChatPerRun}
                      onCheckedChange={(newChatPerRun) =>
                        set({ newChatPerRun })
                      }
                      disabled={saving}
                    />
                  </Label>
                )}
                {hasTime(kind) && (
                  <AccessField
                    value={draft.access}
                    consent={consent}
                    granted={granted}
                    onChange={(access, agreed) => {
                      set({ access });
                      setConsent(agreed);
                    }}
                    consentRef={consentRef}
                    disabled={saving}
                  />
                )}
              </div>
            </CollapsibleContent>
          </CollapsibleRoot>
        </fieldset>
      </div>
      {formError !== null && <FormError>{formError}</FormError>}
      {consentMissing && (
        <p id={consentHintId} className={cn(CAPTION, 'text-muted-foreground')}>
          {t('access.consentHint')}
        </p>
      )}
      <DialogFooter>
        <DialogClose
          render={<Button type="button" variant="outline" />}
          disabled={saving}
        >
          {tCommon('cancel')}
        </DialogClose>
        <Button
          type="submit"
          className="aria-disabled:opacity-50"
          disabled={saving}
          aria-disabled={consentMissing || undefined}
          aria-describedby={consentMissing ? consentHintId : undefined}
        >
          {saving && <LoaderCircleIcon className="animate-spin" aria-hidden />}
          {saving
            ? tCommon('saving')
            : t(opened.task === null ? 'form.create' : 'form.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The value of the chat agent in the list: record ids are UUIDs, so it never meets one. */
const DEFAULT_AGENT = 'default';

type AgentChoice = {
  id: string;
  name: string;
  /** The name as the list shows it, with a mark when the agent is unavailable. */
  label: string;
  icon: LucideIcon;
};

/** The agents of «+» and `@`; the task's own one stays in the list, marked, when it is no longer among them. */
function useAgentChoices(task: TrackerTaskView | null): AgentChoice[] {
  const t = useTranslations('tracker.form');
  const { libraryIndex } = useShellServices();
  const loaded = useStore(libraryIndex, (state) => state.records !== null);

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  const choices = useChatAgents().map(({ chip, icon }) => ({
    id: chip.id,
    name: chip.name,
    label: chip.name,
    icon,
  }));

  const agent = task?.agent ?? null;
  if (agent === null || choices.some(({ id }) => id === agent.id)) {
    return choices;
  }

  const { id, name, kind } = agent;
  const label = loaded ? t('agentGone', { name }) : name;
  return [...choices, { id, name, label, icon: RECORD_KIND_ICON[kind] }];
}

/** Who does the task: the chat agent or one of `agents`. */
function AgentField({
  id,
  agents,
  value,
  onChange,
  error,
  disabled,
}: {
  id: string;
  agents: readonly AgentChoice[];
  /** `null` — the chat agent. */
  value: string | null;
  onChange: (agentId: string | null) => void;
  error: string | undefined;
  disabled: boolean;
}) {
  const t = useTranslations('tracker.form');

  const choices = [
    { id: DEFAULT_AGENT, label: t('defaultAgent'), icon: BotIcon },
    ...agents,
  ];

  return (
    <AdminSelectField
      id={id}
      label={t('agent')}
      value={value ?? DEFAULT_AGENT}
      options={choices.map(({ id: choice, label, icon: Icon }) => ({
        value: choice,
        label,
        content: (
          <>
            <Icon aria-hidden className="text-muted-foreground" />
            {label}
          </>
        ),
      }))}
      onChange={(next) => onChange(next === DEFAULT_AGENT ? null : next)}
      error={error}
      disabled={disabled}
    />
  );
}

/** Where the runs answer: the chat the user chose, while it is there, or the task's own one. */
function ReplyField({
  id,
  chat,
  inChosenChat,
  onChange,
  disabled,
}: {
  id: string;
  chat: NonNullable<TrackerTaskView['conversation']>;
  inChosenChat: boolean;
  onChange: (inChosenChat: boolean) => void;
  disabled: boolean;
}) {
  const t = useTranslations('tracker');
  const tThread = useTranslations('shell.thread');
  return (
    <AdminSelectField
      id={id}
      label={t('form.reply')}
      value={inChosenChat ? 'chosen' : 'own'}
      options={[
        ...(chat.deleted
          ? []
          : [
              {
                value: 'chosen',
                label: t('task.inChat', {
                  title: chat.title.trim() || tThread('untitled'),
                }),
              },
            ]),
        { value: 'own', label: t('form.ownChat') },
      ]}
      onChange={(value) => onChange(value === 'chosen')}
      error={undefined}
      disabled={disabled}
    />
  );
}
