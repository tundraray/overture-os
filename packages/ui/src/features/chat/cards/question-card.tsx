'use client';

import {
  useAgentDescription,
  useWaitingTitle,
} from '../../../use-waiting-title';
import { useIsMobile } from '../../../sidebar';
import { Button } from '../../../button';
import { cn } from '../../../utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../../tooltip';
import { useFeedSelector } from '../feed/feed-context';
import { OriginLabel } from './origin-label';
import { ApprovalButton, ElsewhereReason } from '../../../approval-card';
import { KeyPlate } from '../../../key-plate';
import {
  useDecisionSend,
  WaitingCard,
  WaitingFrameContext,
  type WaitingCardProps,
} from '../../../card-parts';
import { FormBody, type FormKind } from '../../../question-form/form-body';
import {
  draftViolations,
  formAnswers,
  initialDraft,
  stepIds,
  type FieldDraft,
  type FormDraft,
} from '../../../question-form/form-draft';
import { FormSheet } from '../../../question-form/form-sheet';
import { useFormSteps } from '../../../question-form/use-form-steps';
import { useViolationText } from '../../../question-form/violation-text';
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';
import { ArrowLeftIcon, CircleXIcon } from 'lucide-react';
import { cliExecutorOf, cliNameOf } from '@overture-os/client';
import {
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  formFields,
  stepFields,
  type ChoiceStep,
  type Confirmation,
  type DecisionRequest,
  type Form,
} from '@overture-os/contracts';

/** On a narrow screen a form with a step of this many fields or more opens in the bottom sheet (question-card.md). */
const SHEET_FIELDS = 3;

/** Where a digit is typed, not taken as an option's number. */
const TEXT_ENTRY =
  'input:not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]';

const FOCUSABLE = 'button, input, textarea, select, [tabindex]';

/**
 * The first element of a step that takes the Tab: the chosen or the first option, or the first field. A radio group
 * sets its roving tab stop after the render, so a radio counts whatever its `tabIndex` is now.
 */
function firstFocusable(root: HTMLElement | null): HTMLElement | null {
  if (root === null) return null;
  const first = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).find(
    (element) =>
      (element.tabIndex >= 0 || element.role === 'radio') &&
      !element.matches(
        ':disabled, input[type="hidden"], [aria-hidden="true"], [aria-hidden="true"] *',
      ),
  );
  if (first?.role !== 'radio') return first ?? null;
  return (
    first
      .closest('[role="radiogroup"]')
      ?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
    first
  );
}

/**
 * Enter presses the step's main button outside a text field, in a one-line field and in «Other» (Shift+Enter breaks
 * the line there); in a multiline field it breaks the line, and on another button, a link, a chip or a list it is that
 * control's own. Ctrl/⌘+Enter presses it from anywhere in the card (question-card.md, Keyboard).
 */
function pressesMain(
  event: KeyboardEvent<HTMLElement>,
  target: HTMLElement,
): boolean {
  if (event.key !== 'Enter' || event.altKey || event.nativeEvent.isComposing)
    return false;
  if (event.ctrlKey || event.metaKey) return true;
  if (event.shiftKey) return false;
  if (target instanceof HTMLTextAreaElement)
    return target.hasAttribute('data-other-field');
  if (target.matches('input, [role="radio"], [role="checkbox"]')) return true;
  return target.closest('button, a, [role="tab"], [role="combobox"]') === null;
}

/**
 * The card of an `agents.question` decision in the waiting stack (question-card.md, chat-forms KD-1 – KD-3): the agent's
 * form, one step at a time — a step with options or a step of fields — and, after two steps or more, «Review» with every
 * answer. All the answers leave in one decision; «Skip» is `approve: true` without `answers`, and the card never sends
 * `approve: false`. A step with violations of the shared check does not go on: each stands under its field. What is
 * marked lives only here (Invariant 2).
 */
export function QuestionCard({
  confirmation,
  byChat,
  onDecide,
}: WaitingCardProps) {
  const t = useTranslations('agents.question');
  const description = useAgentDescription(confirmation);
  const executor = useFeedSelector(
    ({ view }) => cliExecutorOf(view, confirmation.agentId),
    null,
  );
  const tCli = useTranslations('agents.cli');
  if (confirmation.kind !== AGENTS_QUESTION_CONFIRMATION) return null;
  return (
    <FormCard
      form={confirmation.content}
      confirmation={confirmation}
      onDecide={onDecide}
      variant={{
        kind: 'question',
        label:
          executor === null
            ? t('group', { who: byChat ? 'chat' : 'agent', description })
            : tCli('question', { cli: cliNameOf(executor) }),
        pinned: null,
        intro: <OriginLabel confirmation={confirmation} byChat={byChat} />,
        outro: null,
        refuse: {
          label: t('skip'),
          variant: 'ghost',
          decision: { approve: true },
        },
        sendLabel: t('answer'),
      }}
    />
  );
}

/**
 * The card of an `agents.elicitation` decision (question-card.md, variant «Запрос сервера»; chat-forms KD-4): an MCP
 * server asks for data in the middle of its tool's call. One step of fields without the step's title (the head names the
 * called tool); above it the server's name and address and its whole message, under it who gets the answer. «Send» is
 * `approve: true` with the answers, checked like a question's; «Don't send» is `approve: false`.
 */
export function ElicitationCard({ confirmation, onDecide }: WaitingCardProps) {
  const t = useTranslations('agents.elicitation');
  if (confirmation.kind !== AGENTS_ELICITATION_CONFIRMATION) return null;
  const { server, serverUrl, serverMessage } = confirmation;
  return (
    <FormCard
      form={confirmation.content}
      confirmation={confirmation}
      onDecide={onDecide}
      variant={{
        kind: 'elicitation',
        label: t('group', { server }),
        pinned: <ServerLine server={server} url={serverUrl} />,
        intro: (
          <p className="text-foreground text-body break-words">
            {t('message', { message: serverMessage })}
          </p>
        ),
        outro: (
          <p className="text-muted-foreground text-caption">
            {t('recipient', { server })}
          </p>
        ),
        refuse: {
          label: t('dontSend'),
          variant: 'outline',
          decision: { approve: false },
        },
        sendLabel: t('send'),
      }}
    />
  );
}

/** How many last characters of the address stay when it is cut in the middle. */
const URL_TAIL = 16;

/**
 * Part 4: «{name} · {address}» on one line, Mono, the address cut in the middle so its end shows; the whole address in
 * the tooltip.
 */
function ServerLine({ server, url }: { server: string; url: string }) {
  const t = useTranslations('agents.elicitation');
  const cut = Math.max(0, url.length - URL_TAIL);
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <p className="text-muted-foreground flex min-w-0 font-mono text-mono whitespace-pre">
              <span className="shrink-0">{t('serverName', { server })}</span>
              <span className="truncate">{url.slice(0, cut)}</span>
              <span className="shrink-0">{url.slice(cut)}</span>
            </p>
          }
        />
        <TooltipContent side="top">{url}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** What an agent's question and a server's request differ in (question-card.md, Variants & Sizes). */
type FormVariant = {
  /**
   * A question shows the title of a step of fields (part 7), and its «Answer» waits for one answer at least («Нет
   * ответов»); a server's request sends what the fields hold.
   */
  kind: FormKind;
  /** The card's group name (Accessibility, «Роль»). */
  label: string;
  /** The body's first line that does not scroll with it: the server's address. */
  pinned: ReactNode;
  /** Above the steps: the asking agent's record, or the server's message. */
  intro: ReactNode;
  /** Above the row of actions: who gets the answer. */
  outro: ReactNode;
  /** «Skip» or «Don't send». */
  refuse: {
    label: string;
    variant: 'ghost' | 'outline';
    decision: DecisionRequest;
  };
  /** The main button of the last step and of «Review». */
  sendLabel: string;
};

/** The key's target when the key is the card's own: the keys of a list or a calendar open in a portal stay theirs. */
function ownTarget(event: KeyboardEvent<HTMLElement>): HTMLElement | null {
  const target = event.target;
  return target instanceof HTMLElement && event.currentTarget.contains(target)
    ? target
    : null;
}

function FormCard({
  form,
  confirmation,
  onDecide,
  variant,
}: {
  form: Form;
  confirmation: Confirmation;
  onDecide: WaitingCardProps['onDecide'];
  variant: FormVariant;
}) {
  const t = useTranslations('agents.question');
  const violationText = useViolationText();
  const heading = useWaitingTitle(
    confirmation,
    useFeedSelector(({ view }) => view, null),
  );
  const frame = useContext(WaitingFrameContext);
  const mobile = useIsMobile();
  const fields = formFields(form);
  const sheeted =
    mobile &&
    form.steps.some(
      (formStep) =>
        formStep.kind === 'fields' &&
        stepFields(formStep).length >= SHEET_FIELDS,
    );

  const [draft, setDraft] = useState<FormDraft>(() => initialDraft(form));
  const [sheetOpen, setSheetOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLButtonElement | null>(null);
  const fillRef = useRef<HTMLButtonElement | null>(null);
  const wasExpanded = useRef(frame?.expanded ?? false);
  const answerHintId = useId();

  const answers = formAnswers(form, draft);
  const violations = draftViolations(form, answers);
  const anyAnswer =
    Object.keys(answers.values).length > 0 ||
    Object.keys(answers.other).length > 0;

  const steps = useFormSteps(form, violations);
  const { current, isReview, step, sends, place, refused, shown } = steps;

  /** The step's first option or field, and on «Review» the main button (question-card.md, Focus). */
  const focusStep = (): void => {
    if (isReview) mainRef.current?.focus();
    else firstFocusable(bodyRef.current)?.focus();
  };

  useEffect(() => {
    const want = steps.takePendingFocus();
    if (want === 'step') focusStep();
    if (want === 'invalid')
      bodyRef.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  });
  // Opened by its head, the card takes the focus to its step; opened by the stack («To the request», the next card
  // after an answer) it leaves the focus to the stack.
  useEffect(() => {
    const expanded = frame?.expanded ?? false;
    const was = wasExpanded.current;
    wasExpanded.current = expanded;
    if (was || !expanded) return;
    const head = document.activeElement;
    if (
      !(head instanceof HTMLElement) ||
      head.getAttribute('aria-controls') !== frame?.bodyId
    )
      return;
    if (sheeted) fillRef.current?.focus();
    else focusStep();
  });

  /** The error under a field: what the server refused, else a violation of the check once it shows. */
  const errorOf = (id: string): string | null => {
    const field = fields.find((candidate) => candidate.id === id);
    if (field === undefined) return null;
    const kind =
      refused[id] ??
      (shown.has(id)
        ? violations.find((violation) => violation.id === id)?.kind
        : undefined);
    return kind === undefined
      ? null
      : violationText(field, kind, answers.values[id]);
  };

  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    'answer' | 'refuse',
    DecisionRequest
  >(async (decision) => {
    try {
      await onDecide(decision);
    } catch (error) {
      steps.refuseWith(error);
      throw error;
    }
  });

  const send = (
    which: 'answer' | 'refuse',
    decision: DecisionRequest,
  ): void => {
    steps.clearRefused();
    void decide(which, decision);
  };

  /** The question belongs to another computer of the user: here it is only read. */
  const elsewhere = confirmation.otherDesktop === true;
  const elsewhereId = useId();
  const answerUnavailable = variant.kind === 'question' && !anyAnswer;

  const answer = (): void => {
    if (busy || elsewhere || answerUnavailable) return;
    const first = violations[0];
    if (first !== undefined) {
      steps.goTo(first.step);
      steps.showStep(first.step);
      return;
    }
    send('answer', { approve: true, answers });
  };

  const next = (): void => {
    if (busy) return;
    if (sends) answer();
    else steps.next();
  };

  const back = (): void => {
    if (!busy) steps.back();
  };

  /** A digit picks the option with that number; the digit of «Other» puts the focus into its field. */
  const pickNumber = (choiceStep: ChoiceStep, number: number): void => {
    const root = bodyRef.current;
    const control = root?.querySelector<HTMLElement>(
      `[aria-keyshortcuts="${number}"]`,
    );
    if (root === null || control === null || control === undefined) return;
    const isOther =
      choiceStep.allowOther && number === choiceStep.options.length + 1;
    if (!(isOther && draft.choices[choiceStep.id]?.otherChosen === true))
      control.click();
    if (isOther) root.querySelector<HTMLElement>('[data-other-field]')?.focus();
  };

  /** question-card.md, Keyboard: the keys the card and its sheet share. */
  const onFormKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = ownTarget(event);
    if (target === null) return;
    if (pressesMain(event, target)) {
      // The card's own press: the composer never sees it.
      event.preventDefault();
      event.stopPropagation();
      next();
      return;
    }
    const plain = !event.ctrlKey && !event.metaKey;
    if (event.key === 'ArrowLeft' && event.altKey && plain) {
      if (current === 0) return;
      event.preventDefault();
      back();
      return;
    }
    if (
      /^[1-9]$/.test(event.key) &&
      plain &&
      !event.altKey &&
      step?.kind === 'choice' &&
      !target.matches(TEXT_ENTRY)
    ) {
      event.preventDefault();
      pickNumber(step, Number(event.key));
    }
  };

  /** In the stack Esc folds the card; the sheet closes on Esc by itself. */
  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && ownTarget(event) !== null) {
      event.preventDefault();
      frame?.fold();
      return;
    }
    onFormKeyDown(event);
  };

  const changeDraft = (change: (was: FormDraft) => FormDraft): void => {
    clearFailure();
    steps.clearRefusal();
    setDraft(change);
  };
  const changeField = (id: string, value: FieldDraft): void => {
    steps.fieldChanged(id);
    changeDraft((was) => ({ ...was, fields: { ...was.fields, [id]: value } }));
  };

  const stepErrors =
    step?.kind === 'fields'
      ? Object.fromEntries(
          stepIds(step).flatMap((id) => {
            const error = errorOf(id);
            return error === null ? [] : [[id, error] as const];
          }),
        )
      : {};
  const errorCount = Object.keys(stepErrors).length;

  const primaryLabel = sends ? variant.sendLabel : t('next');
  /** The sheet's title is the head's title (question-card.md, «Узкий экран»). */
  const sheetTitle = heading;
  const mainUnavailable = sends && (elsewhere || answerUnavailable);
  /**
   * The sheet's title already names a step that has the head's title: in the sheet that step shows no second heading,
   * and the title carries the counter.
   */
  const sheetNamesStep =
    (step?.kind === 'choice' ? step.question : step?.title) === sheetTitle;

  const body = {
    form,
    kind: variant.kind,
    steps,
    draft,
    answers,
    errors: stepErrors,
    busy,
    failed,
    intro: variant.intro,
    outro: variant.outro,
    bodyRef,
    onDraftChange: changeDraft,
    onFieldChange: changeField,
    onFieldBlur: steps.fieldLeft,
  };

  /**
   * The row of actions, in the stack and in the sheet alike: «Back» on the left, the refusal and the main button at the
   * end. Below 480 px «Back» is a 40 × 40 icon and the error summary takes its own line above the row.
   */
  const formActions = (
    <>
      {current > 0 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-keyshortcuts="Alt+ArrowLeft"
          onClick={back}
          className="max-[30rem]:size-10 max-[30rem]:px-0"
        >
          <ArrowLeftIcon aria-hidden />
          <span className="max-[30rem]:sr-only">{t('back')}</span>
        </Button>
      )}
      {/* The spacer that pushes the buttons right and holds the key hint or the error summary; the hint shows only where it fits. */}
      <span
        className={cn(
          '@container flex min-w-0 flex-1 items-center gap-1 text-caption',
          errorCount > 0 && 'max-[30rem]:order-first max-[30rem]:basis-full',
        )}
      >
        {errorCount > 0 ? (
          <span className="text-destructive flex items-center gap-1">
            <CircleXIcon aria-hidden className="size-3.5 shrink-0" />
            {t('fixFields', { count: errorCount })}
          </span>
        ) : (
          step?.kind === 'choice' && (
            <span
              aria-hidden
              className="text-muted-foreground hidden items-center gap-1 @min-[16rem]:md:pointer-fine:flex"
            >
              <KeyPlate>1</KeyPlate>–
              <KeyPlate>
                {step.options.length + (step.allowOther ? 1 : 0)}
              </KeyPlate>
              {t('keysSelect')} ·<KeyPlate>Enter</KeyPlate>
              {sends ? t('keysAnswer') : t('keysNext')}
            </span>
          )
        )}
      </span>
      {mainUnavailable && !elsewhere && (
        <span id={answerHintId} hidden>
          {t('answerUnavailable')}
        </span>
      )}
      <ApprovalButton
        label={variant.refuse.label}
        variant={variant.refuse.variant}
        pressed={pressed === 'refuse'}
        busy={busy}
        // Keeps the buttons at the end when the error summary leaves the row for its own line.
        className="ms-auto"
        unavailable={elsewhere}
        describedBy={elsewhere ? elsewhereId : undefined}
        onClick={() => {
          if (!elsewhere) send('refuse', variant.refuse.decision);
        }}
      />
      <ApprovalButton
        label={
          <>
            {primaryLabel}
            <KeyPlate className="hidden md:pointer-fine:flex">↵</KeyPlate>
          </>
        }
        variant="default"
        pressed={pressed === 'answer'}
        busy={busy}
        unavailable={mainUnavailable}
        describedBy={
          !mainUnavailable ? undefined : elsewhere ? elsewhereId : answerHintId
        }
        keyShortcuts="Enter Control+Enter Meta+Enter"
        buttonRef={(element) => {
          mainRef.current = element;
        }}
        onClick={next}
      />
      {elsewhere && <ElsewhereReason id={elsewhereId} />}
    </>
  );

  const announcement = (
    <p role="status" className="sr-only">
      {steps.spoken !== null && (
        <span key={steps.spoken.seq}>{steps.spoken.text}</span>
      )}
    </p>
  );

  return (
    <WaitingCard
      label={variant.label}
      confirmation={confirmation}
      state="open"
      narrow="form"
      onKeyDown={onCardKeyDown}
      body={
        sheeted ? (
          <>
            <p className="text-muted-foreground text-caption">
              {t('fieldCount', { count: fields.length })}
            </p>
            {announcement}
            <FormSheet
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              title={sheetTitle}
              titlePlace={sheetNamesStep ? place : null}
              pinned={variant.pinned}
              initialFocus={() =>
                isReview ? mainRef.current : firstFocusable(bodyRef.current)
              }
              // After an answer the card is leaving: the stack moves the focus, not the sheet.
              finalFocus={() =>
                fillRef.current?.closest('[inert]') === null
                  ? fillRef.current
                  : false
              }
              onKeyDown={onFormKeyDown}
              actions={formActions}
            >
              <FormBody
                {...body}
                pinned={null}
                stepHeaded={!sheetNamesStep}
                // Without a size container the 560 px rule never holds: the sheet's labels stand above.
                fieldsClassName="[container-type:normal]"
              />
            </FormSheet>
          </>
        ) : (
          <>
            <FormBody {...body} pinned={variant.pinned} stepHeaded />
            {announcement}
          </>
        )
      }
      actions={
        sheeted ? (
          <Button
            ref={fillRef}
            type="button"
            size="sm"
            onClick={() => setSheetOpen(true)}
          >
            {t('fillIn')}
          </Button>
        ) : (
          formActions
        )
      }
    />
  );
}
