'use client';

import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { useTranslations } from 'next-intl';
import { ArrowLeftIcon, CircleXIcon } from 'lucide-react';
import {
  FormSchema,
  formFields,
  type ChoiceStep,
  type DecisionRequest,
  type Form,
  type FormViolationKind,
} from '@overture-os/contracts';
import { KeyPlate } from '@/components/key-plate';
import {
  QuestionFlow,
  type FlowStep,
} from '@/components/tool-ui/question-flow/question-flow';
import { useValueText } from '@/components/announcer';
import { SheetHandle } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  DIALOG_OVERLAY,
  DIALOG_POPUP,
  DIALOG_TITLE,
  Dialog,
  DialogPopup,
} from '@/components/ui/dialog';
import {
  DecisionButton,
  ErrorLine,
  OriginLabel,
  useDecisionSend,
  WaitingCard,
  WaitingFrameContext,
  type WaitingCardProps,
} from '@/features/chat/cards/card-parts';
import { prefersReducedMotion } from '@/features/chat/cards/queue-tray';
import { waitingTitleOf } from '@/features/chat/feed/to-feed';
import { useIsMobile } from '@/hooks/use-mobile';
import { isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import {
  draftViolations,
  formAnswers,
  initialDraft,
  isStepAnswered,
  stepIds,
  type FieldDraft,
  type FormDraft,
} from './form/form-draft';
import { FieldsStepBody } from './form/form-fields';
import {
  ChoiceStepBody,
  COUNTER_ROOM,
  ReviewStepBody,
  StepCounter,
  StepHeading,
  type StepPlace,
} from './form/form-steps';
import { useViolationText } from './form/violation-text';

/** In a form of several steps a picked option of a one-answer step leads on by itself after this pause. */
const AUTO_ADVANCE_MS = 180;

/** Why the last send failed: the server refused values it could bind to fields, or anything else. */
type Refusal = 'fields' | 'other' | null;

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
 * question-card.md, «Смена шага»: the body's height follows the new step over 200 ms; under reduced motion it changes
 * at once.
 */
function useHeightFollow(
  ref: RefObject<HTMLDivElement | null>,
  step: number,
): void {
  const last = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const from = last.current;
    if (box === null || from === null || prefersReducedMotion()) return;
    const to = box.offsetHeight;
    if (to === from) return;
    const settle = (): void => {
      box.style.height = '';
      box.style.overflow = '';
      box.style.transition = '';
    };
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === box) settle();
    };
    box.style.height = `${from}px`;
    box.style.overflow = 'hidden';
    // The start height is laid out before the transition to the new one begins.
    void box.offsetHeight;
    box.style.transition = 'height var(--duration-normal) var(--ease-out)';
    box.style.height = `${to}px`;
    box.addEventListener('transitionend', onEnd);
    return () => {
      box.removeEventListener('transitionend', onEnd);
      settle();
    };
  }, [ref, step]);
  useLayoutEffect(() => {
    last.current = ref.current?.offsetHeight ?? null;
  });
}

/** The card's form, or null — logged — when the content is outside the contract. */
function formOf(confirmation: WaitingCardProps['confirmation']): Form | null {
  const parsed = FormSchema.safeParse(confirmation.content);
  if (parsed.success) return parsed.data;
  logger.error('[web-feed] form card outside the contract', {
    decisionId: confirmation.decisionId,
    kind: confirmation.kind,
  });
  return null;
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
  const form = formOf(confirmation);
  if (form === null) return null;
  return (
    <FormCard
      form={form}
      confirmation={confirmation}
      onDecide={onDecide}
      variant={{
        label: t('group', {
          who: byChat ? 'chat' : 'agent',
          description: confirmation.description,
        }),
        pinned: null,
        intro: <OriginLabel confirmation={confirmation} byChat={byChat} />,
        outro: null,
        headed: true,
        needsAnswer: true,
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
  const form = formOf(confirmation);
  const { server, serverUrl, serverMessage } = confirmation;
  if (form === null) return null;
  if (server === null || serverUrl === null || serverMessage === null) {
    logger.error('[web-feed] server request without its server', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  return (
    <FormCard
      form={form}
      confirmation={confirmation}
      onDecide={onDecide}
      variant={{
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
        headed: false,
        needsAnswer: false,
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
  /** The card's group name (Accessibility, «Роль»). */
  label: string;
  /** The body's first line that does not scroll with it: the server's address. */
  pinned: ReactNode;
  /** Above the steps: the asking agent's record, or the server's message. */
  intro: ReactNode;
  /** Above the row of actions: who gets the answer. */
  outro: ReactNode;
  /** A step of fields shows its title (part 7). */
  headed: boolean;
  /** «Answer» waits for one answer at least («Нет ответов»); «Send» sends what the fields hold. */
  needsAnswer: boolean;
  /** «Skip» or «Don't send». */
  refuse: {
    label: string;
    variant: 'ghost' | 'outline';
    decision: DecisionRequest;
  };
  /** The main button of the last step and of «Review». */
  sendLabel: string;
};

function FormCard({
  form,
  confirmation,
  onDecide,
  variant,
}: Omit<WaitingCardProps, 'byChat'> & { form: Form; variant: FormVariant }) {
  const t = useTranslations('agents.question');
  const violationText = useViolationText();
  const valueText = useValueText();
  const frame = useContext(WaitingFrameContext);
  const mobile = useIsMobile();
  const fields = formFields(form);
  const stepCount = form.steps.length;
  const reviewIndex = stepCount >= 2 ? stepCount : null;
  const total = stepCount + (reviewIndex === null ? 0 : 1);
  const sheeted =
    mobile &&
    form.steps.some(
      (formStep) =>
        formStep.kind === 'fields' &&
        formStep.sections.reduce(
          (count, section) => count + section.fields.length,
          0,
        ) >= SHEET_FIELDS,
    );

  const [draft, setDraft] = useState<FormDraft>(() => initialDraft(form));
  const [current, setCurrent] = useState(0);
  const [reached, setReached] = useState(0);
  /** «Edit» on «Review» led here: «Next» goes back to «Review». */
  const [backToReview, setBackToReview] = useState(false);
  /** Fields whose errors show: left after a first input, or checked by a press of the step's main button. */
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  /** What the server refused, by id, until the field changes. */
  const [refused, setRefused] = useState<
    Readonly<Record<string, FormViolationKind>>
  >({});
  const [refusal, setRefusal] = useState<Refusal>(null);
  /** The side the shown step came in from; null once it stands (and for the first step). */
  const [direction, setDirection] = useState<'forward' | 'back' | null>(null);
  /** The card's polite phrase: the step it went to, or the errors of a press; `seq` makes a repeat a new one. */
  const [spoken, setSpoken] = useState<{ seq: number; text: string } | null>(
    null,
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const heightRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLButtonElement | null>(null);
  const fillRef = useRef<HTMLButtonElement | null>(null);
  /** Where the focus goes after this render: the new step, or the first field with an error. */
  const pendingFocus = useRef<'step' | 'invalid' | null>(null);
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasExpanded = useRef(frame?.expanded ?? false);
  const answerHintId = useId();
  useHeightFollow(heightRef, current);

  const answers = formAnswers(form, draft);
  const violations = draftViolations(form, answers);
  const anyAnswer =
    Object.keys(answers.values).length > 0 ||
    Object.keys(answers.other).length > 0;

  const isReview = current === reviewIndex;
  const step = isReview ? undefined : form.steps[current];
  const lastStep = reviewIndex === null;
  const sends = isReview || lastStep;

  /** The step's first option or field, and on «Review» the main button (question-card.md, Focus). */
  const focusStep = (): void => {
    if (isReview) mainRef.current?.focus();
    else firstFocusable(bodyRef.current)?.focus();
  };

  useEffect(() => {
    const want = pendingFocus.current;
    pendingFocus.current = null;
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
  useEffect(
    () => () => {
      if (advance.current !== null) clearTimeout(advance.current);
    },
    [],
  );

  const speak = (text: string): void =>
    setSpoken((was) => ({ seq: (was?.seq ?? 0) + 1, text }));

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

  const headingOf = (index: number): string => {
    const target = form.steps[index];
    if (target === undefined) return t('reviewHeading');
    return target.kind === 'choice' ? target.question : target.title;
  };

  /** Another step: it comes in from the side of travel, takes the focus and is announced. */
  const goTo = (index: number, opts?: { toReview?: boolean }): void => {
    if (index !== current) {
      setDirection(index > current ? 'forward' : 'back');
      pendingFocus.current = 'step';
      speak(
        t('stepAnnounce', {
          number: index + 1,
          total,
          heading: headingOf(index),
        }),
      );
    }
    setCurrent(index);
    setReached((was) => Math.max(was, index));
    setBackToReview(opts?.toReview ?? false);
  };
  /** Shows the errors of a step's fields, announces their count and puts the focus into the first wrong one. */
  const showStep = (index: number): void => {
    const target = form.steps[index];
    if (target === undefined) return;
    setShown((was) => new Set([...was, ...stepIds(target)]));
    pendingFocus.current = 'invalid';
    const wrong = new Set(
      violations
        .filter((violation) => violation.step === index)
        .map((violation) => violation.id),
    );
    if (wrong.size > 0) speak(t('fixFields', { count: wrong.size }));
  };

  /** A 400 with violations: the card goes to the step of the first refused field and shows them there. */
  function refuseWith(error: unknown): void {
    const found =
      isApiRequestError(error) && error.violations !== undefined
        ? error.violations
        : [];
    const bound = found.filter((violation) =>
      fields.some((field) => field.id === violation.id),
    );
    if (bound.length === 0 || bound.length !== found.length) {
      setRefusal(found.length > 0 ? 'other' : null);
    } else setRefusal('fields');
    if (bound.length === 0) return;
    setRefused(
      Object.fromEntries(
        bound.map((violation) => [violation.id, violation.kind]),
      ),
    );
    const at = form.steps.findIndex((candidate) =>
      stepIds(candidate).includes(bound[0].id),
    );
    if (at === -1) return;
    goTo(at);
    pendingFocus.current = 'invalid';
  }

  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    'answer' | 'refuse'
  >(async (decision) => {
    try {
      await onDecide(decision);
    } catch (error) {
      refuseWith(error);
      throw error;
    }
  });

  const send = (
    which: 'answer' | 'refuse',
    decision: DecisionRequest,
  ): void => {
    // The log names the card and the action, never the answers (Security Considerations).
    logger.info('[web-feed] question card decision', {
      decisionId: confirmation.decisionId,
      action: which,
    });
    setRefused({});
    setRefusal(null);
    void decide(which, decision);
  };

  const answerUnavailable = variant.needsAnswer && !anyAnswer;

  const answer = (): void => {
    if (busy || answerUnavailable) return;
    const first = violations[0];
    if (first !== undefined) {
      goTo(first.step);
      showStep(first.step);
      return;
    }
    send('answer', { approve: true, answers });
  };

  const next = (): void => {
    if (busy) return;
    if (sends) {
      answer();
      return;
    }
    if (step !== undefined && violations.some((v) => v.step === current)) {
      showStep(current);
      return;
    }
    goTo(backToReview ? (reviewIndex ?? current) : current + 1);
  };

  const back = (): void => {
    if (busy || current === 0) return;
    goTo(current - 1);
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

  /** question-card.md, Keyboard; the sheet closes on Esc by itself. */
  const onKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    inSheet: boolean,
  ): void => {
    const target = event.target;
    // The keys of a list or a calendar open in a portal stay theirs.
    if (
      !(target instanceof HTMLElement) ||
      !event.currentTarget.contains(target)
    )
      return;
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
    if (event.key === 'Escape' && !inSheet) {
      event.preventDefault();
      frame?.fold();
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

  const changeDraft = (change: (was: FormDraft) => FormDraft): void => {
    clearFailure();
    setRefusal(null);
    setDraft(change);
  };
  const changeField = (id: string, value: FieldDraft): void => {
    setEdited((was) => new Set([...was, id]));
    setRefused((was) =>
      Object.fromEntries(Object.entries(was).filter(([key]) => key !== id)),
    );
    changeDraft((was) => ({ ...was, fields: { ...was.fields, [id]: value } }));
  };
  const leaveField = (id: string): void => {
    if (edited.has(id)) setShown((was) => new Set([...was, id]));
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

  const flowSteps: FlowStep[] = [
    ...form.steps.map((formStep) => ({
      label: formStep.header,
      answered: isStepAnswered(formStep, answers),
    })),
    ...(reviewIndex === null ? [] : [{ label: t('review'), answered: false }]),
  ].map(({ label, answered }, index) => ({
    label,
    name: t('stepName', {
      label,
      number: index + 1,
      total,
      answered:
        index === reviewIndex || index === current || index > reached
          ? 'other'
          : answered
            ? 'yes'
            : 'no',
    }),
    state:
      index === current
        ? 'current'
        : index > reached
          ? 'future'
          : answered
            ? 'answered'
            : 'unanswered',
  }));

  const primaryLabel = sends ? variant.sendLabel : t('next');
  /** The sheet's title is the head's title (question-card.md, «Узкий экран»). */
  const sheetTitle = String(valueText(waitingTitleOf(confirmation)));
  const mainUnavailable = sends && answerUnavailable;
  /** The counter the step's heading carries below 480 px, in a form of several steps. */
  const place: StepPlace | null =
    reviewIndex === null ? null : { number: current + 1, total };
  /**
   * The sheet's title already names a step that has the head's title: in the sheet that step shows no second heading,
   * and the title carries the counter.
   */
  const sheetNamesStep =
    (step?.kind === 'choice' ? step.question : step?.title) === sheetTitle;

  const formBody = (inSheet: boolean): ReactNode => {
    const headed = !(inSheet && sheetNamesStep);
    return (
      <>
        {/* The address stays as the body scrolls (part 4): the stack's tint hides what passes under it; the sheet holds
          it above its scrolling part. */}
        {variant.pinned !== null && !inSheet && (
          <div className="bg-approval-subtle sticky top-0 z-10">
            {variant.pinned}
          </div>
        )}
        {variant.intro}
        {reviewIndex !== null && (
          <QuestionFlow
            steps={flowSteps}
            current={current}
            listLabel={t('steps')}
            onOpen={(index) => goTo(index)}
          />
        )}
        <div ref={heightRef}>
          <div
            key={current}
            ref={bodyRef}
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) setDirection(null);
            }}
            className={cn(
              'flex min-w-0 flex-col gap-3 max-[30rem]:gap-2',
              direction !== null && 'animate-step-in',
              direction === 'forward' && '[--step-from:0.75rem]',
              direction === 'back' && '[--step-from:-0.75rem]',
            )}
          >
            {isReview && (
              <ReviewStepBody
                form={form}
                place={{ number: current + 1, total }}
                answers={answers}
                disabled={busy}
                onEdit={(index) => goTo(index, { toReview: true })}
              />
            )}
            {step?.kind === 'choice' && (
              <ChoiceStepBody
                step={step}
                headed={headed}
                place={headed ? place : null}
                draft={draft.choices[step.id]}
                disabled={busy}
                onChange={(choice) =>
                  changeDraft((was) => ({
                    ...was,
                    choices: { ...was.choices, [step.id]: choice },
                  }))
                }
                onPick={() => {
                  if (lastStep) return;
                  if (advance.current !== null) clearTimeout(advance.current);
                  advance.current = setTimeout(() => {
                    advance.current = null;
                    goTo(backToReview ? (reviewIndex ?? current) : current + 1);
                  }, AUTO_ADVANCE_MS);
                }}
              />
            )}
            {step?.kind === 'fields' && (
              <>
                {variant.headed && headed && (
                  <StepHeading text={step.title} place={place} />
                )}
                <FieldsStepBody
                  step={step}
                  draft={draft}
                  errors={stepErrors}
                  disabled={busy}
                  onChange={changeField}
                  onBlur={leaveField}
                  // Without a size container the 560 px rule never holds: the sheet's labels stand above.
                  className={inSheet ? '[container-type:normal]' : undefined}
                />
              </>
            )}
          </div>
        </div>
        {variant.outro}
        {failed && refusal !== 'fields' && (
          <ErrorLine>
            {refusal === 'other' ? t('notAccepted') : t('sendFailed')}
          </ErrorLine>
        )}
      </>
    );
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
      {/* The spacer that pushes the buttons right and holds the key hint or the error summary. */}
      <span
        className={cn(
          'flex min-w-0 flex-1 items-center gap-1 text-caption',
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
              className="text-muted-foreground hidden items-center gap-1 md:pointer-fine:flex"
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
      {mainUnavailable && (
        <span id={answerHintId} hidden>
          {t('answerUnavailable')}
        </span>
      )}
      <DecisionButton
        label={variant.refuse.label}
        variant={variant.refuse.variant}
        pressed={pressed === 'refuse'}
        busy={busy}
        // Keeps the buttons at the end when the error summary leaves the row for its own line.
        className="ms-auto"
        onClick={() => send('refuse', variant.refuse.decision)}
      />
      <DecisionButton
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
        describedBy={mainUnavailable ? answerHintId : undefined}
        keyShortcuts="Enter Control+Enter Meta+Enter"
        buttonRef={(element) => {
          mainRef.current = element;
        }}
        onClick={next}
      />
    </>
  );

  const announcement = (
    <p role="status" className="sr-only">
      {spoken !== null && <span key={spoken.seq}>{spoken.text}</span>}
    </p>
  );

  return (
    <WaitingCard
      label={variant.label}
      confirmation={confirmation}
      state="open"
      narrow="form"
      onKeyDown={(event) => onKeyDown(event, false)}
      body={
        sheeted ? (
          <>
            <p className="text-muted-foreground text-caption">
              {t('fieldCount', { count: fields.length })}
            </p>
            {announcement}
            <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Backdrop className={DIALOG_OVERLAY} />
                <DialogPopup
                  data-waiting-sheet
                  initialFocus={() =>
                    isReview ? mainRef.current : firstFocusable(bodyRef.current)
                  }
                  // After an answer the card is leaving: the stack moves the focus, not the sheet.
                  finalFocus={() =>
                    fillRef.current?.closest('[inert]') === null
                      ? fillRef.current
                      : false
                  }
                  onKeyDown={(event) => onKeyDown(event, true)}
                  className={cn(
                    DIALOG_POPUP,
                    'flex h-[92dvh] flex-col gap-0 overflow-hidden',
                  )}
                >
                  <SheetHandle />
                  <div className="relative">
                    <DialogPrimitive.Title
                      className={cn(
                        DIALOG_TITLE,
                        'pb-2',
                        sheetNamesStep && place !== null && COUNTER_ROOM,
                      )}
                    >
                      {sheetTitle}
                    </DialogPrimitive.Title>
                    {sheetNamesStep && place !== null && (
                      <StepCounter place={place} />
                    )}
                  </div>
                  {variant.pinned}
                  <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto pb-3 text-ui max-[30rem]:pt-2">
                    {formBody(true)}
                  </div>
                  <div className="border-border flex shrink-0 flex-wrap items-center gap-2 border-t pt-2">
                    {formActions}
                  </div>
                </DialogPopup>
              </DialogPrimitive.Portal>
            </Dialog>
          </>
        ) : (
          <>
            {formBody(false)}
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
