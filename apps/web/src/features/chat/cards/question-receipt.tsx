'use client';

import { cn } from '@overture-os/ui';
import { useTranslations } from 'next-intl';
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleMinusIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import type { Form, FormAnswers } from '@overture-os/contracts';
import { StatusGlyph } from '@/components/agent-status';
import {
  CollapsibleRoot as Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/collapsible-root';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  SEARCH_MARK_CLASS,
  useCallMarkProps,
  useOpenOnMark,
} from '@/features/chat/feed/search-target';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import { useCallTime } from '@/features/chat/thread/tool-call-outcome';
import {
  TIMELINE_ROW_CLASS,
  TimelineChevron,
} from '@/features/chat/thread/timeline-row';
import { useAnswerRows } from './form/answer-text';

/**
 * The row of an `ask_user` call once its question closed (question-card.md, «Квитанция в ленте»; chat-forms C3 web,
 * Flow 1): the answers from the closed decision with the same `callId`, never from the result's text. An answered
 * question shows its answers in one line and, expanded, the pairs «question or field label — answer»; a skipped one
 * and one a stop ended say so. A question still open, or one no decision stands behind, is the general call row.
 */
export function QuestionReceipt({
  data: form,
  call,
}: {
  data: Form;
  call: ToolCallMessagePartProps;
}) {
  const decision = useFeedSelector(
    (state) =>
      state.view?.decisions.find(
        (candidate) => candidate.callId === call.toolCallId,
      ) ?? null,
    null,
  );
  if (decision === null || decision.status === 'open')
    return <ToolFallback {...call} />;
  const answers =
    decision.status === 'resolved' ? decision.resolution?.answers : undefined;
  if (answers !== undefined)
    return <AnsweredRow form={form} answers={answers} call={call} />;
  return decision.status === 'resolved' ? (
    <ClosedRow Icon={CircleMinusIcon} text="skipped" call={call} />
  ) : (
    <ClosedRow Icon={CircleDashedIcon} text="notNeeded" call={call} />
  );
}

/** «You skipped the question» or «Not needed»: a muted line that does not expand. */
function ClosedRow({
  Icon,
  text,
  call,
}: {
  Icon: LucideIcon;
  text: 'skipped' | 'notNeeded';
  call: ToolCallMessagePartProps;
}) {
  const t = useTranslations('agents.question.receipt');
  const markProps = useCallMarkProps(call.toolCallId);
  const { at, time } = useCallTime(call.artifact);
  return (
    <div
      {...markProps}
      className={cn(
        'text-muted-foreground flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-ui touch:min-h-9',
        SEARCH_MARK_CLASS,
      )}
    >
      <span className="inline-flex size-4 shrink-0 items-center justify-center">
        <StatusGlyph Icon={Icon} spinning={false} />
      </span>
      <span className="min-w-0 truncate">{t(text)}</span>
      <CallTime at={at} time={time} />
    </div>
  );
}

/** The call's time after the row's text; below 768 px it gives its place to the text, as on any call row. */
function CallTime({ at, time }: { at: string; time: string }) {
  return (
    <time
      dateTime={at}
      className="shrink-0 text-caption whitespace-nowrap tabular-nums max-md:hidden"
    >
      {time}
    </time>
  );
}

/** An answered question: the answers of the steps in one line; expanded, a pair per step with options and per field. */
function AnsweredRow({
  form,
  answers,
  call,
}: {
  form: Form;
  answers: FormAnswers;
  call: ToolCallMessagePartProps;
}) {
  const t = useTranslations('agents.question.receipt');
  const answerRows = useAnswerRows();
  const [open, setOpen] = useOpenOnMark(
    (mark) => mark.callId === call.toolCallId,
  );
  const markProps = useCallMarkProps(call.toolCallId);
  const { at, time } = useCallTime(call.artifact);
  const parts = answerRows(form, answers, 'question');
  // A step's answers joined by commas; a step without any reads «— no answer».
  const summary = form.steps
    .map((_, index) => {
      const given = parts.flatMap((part) =>
        part.step === index && part.answer !== null ? [part.answer] : [],
      );
      return given.length === 0 ? t('noAnswer') : given.join(', ');
    })
    .join(' · ');
  return (
    <Collapsible
      {...markProps}
      open={open}
      onOpenChange={setOpen}
      className={cn('w-full', SEARCH_MARK_CLASS)}
    >
      <CollapsibleTrigger className={TIMELINE_ROW_CLASS}>
        <span className="text-success inline-flex size-4 shrink-0 items-center justify-center">
          <StatusGlyph Icon={CircleCheckIcon} spinning={false} />
        </span>
        <span className="min-w-0 truncate">
          {open ? t('answered') : t('answeredSummary', { summary })}
        </span>
        <CallTime at={at} time={time} />
        <TimelineChevron />
      </CollapsibleTrigger>
      <CollapsibleContent className="data-open:animate-collapsible-down data-closed:animate-collapsible-up overflow-hidden [--tw-duration:var(--duration-normal)]">
        <dl className="flex flex-col gap-1 ps-7.5 pe-2 pt-0.5 pb-1">
          {parts.map((part, index) => (
            <div
              key={index}
              className="flex min-w-0 flex-col gap-x-3 min-[480px]:flex-row"
            >
              <dt className="text-muted-foreground shrink-0 text-ui break-words min-[480px]:w-2/5 min-[480px]:max-w-60">
                {part.label}
              </dt>
              <dd className="text-foreground min-w-0 flex-1 text-ui break-words whitespace-pre-wrap">
                {part.answer ?? t('noAnswer')}
              </dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}
