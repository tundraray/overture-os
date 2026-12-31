'use client';

import {
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { useTranslations } from 'use-intl';

import type { DecisionRequest } from '@overture-os/contracts';

import { ApprovalButton } from '../../../../approval-card';
import {
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../../card-parts';
import {
  BRIEF_PARTS,
  briefOf,
  pickText,
  type BriefField,
  type BriefText,
} from '../../../../decision-brief';
import { Textarea } from '../../../../textarea';

import { ActionCard } from './action-card';
import { BriefRecordLabel, SelfLearningNote } from './decision-brief';
import { REJECT, SendFailed } from './decision-parts';

/** The launch of a deep agent by its brief, which can be edited first; an unreadable brief is asked as an action. */
export function BriefCard(props: WaitingCardProps) {
  const { confirmation, onDecide } = props;
  const t = useTranslations('agents');

  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    'launch' | 'launchEdited' | 'reject',
    DecisionRequest
  >(onDecide);

  const [emptyQuestion, setEmptyQuestion] = useState(false);

  const { draft, setDraft, fieldRef, editButtonRef, start, cancel, onKeyDown } =
    useCardEdit<BriefText>({
      busy,
      onCancel: () => {
        clearFailure();
        setEmptyQuestion(false);
      },
    });

  const brief = briefOf(confirmation);
  if (brief === null) return <ActionCard {...props} />;

  const launchDecision = (text: BriefText): DecisionRequest => ({
    approve: true,
    args: {
      deepAgent: brief.deepAgent,
      ...(brief.files !== undefined && { files: brief.files }),
      ...pickText(text),
    },
  });

  const changeField = (field: BriefField, value: string): void => {
    setDraft((current) =>
      current === null ? null : { ...current, [field]: value },
    );

    if (field === 'question') setEmptyQuestion(false);
  };

  let fields: ReactNode;
  let actions: ReactNode;
  if (draft === null) {
    fields = <BriefView text={brief.text} />;

    actions = (
      <>
        <ApprovalButton
          label={t('decision.launch')}
          variant="default"
          pressed={pressed === 'launch'}
          busy={busy}
          onClick={() => void decide('launch', launchDecision(brief.text))}
        />
        <ApprovalButton
          label={t('decision.edit')}
          variant="outline"
          pressed={false}
          busy={busy}
          onClick={() => {
            clearFailure();
            start(brief.text);
          }}
          buttonRef={(element) => {
            editButtonRef.current = element;
          }}
        />
        <ApprovalButton
          label={t('decision.reject')}
          variant="ghost"
          pressed={pressed === 'reject'}
          busy={busy}
          onClick={() => void decide('reject', REJECT)}
        />
      </>
    );
  } else {
    const launchEdited = (): void => {
      // A brief without a question is not sent.
      const empty = draft.question.trim() === '';
      setEmptyQuestion(empty);
      if (!empty) void decide('launchEdited', launchDecision(draft));
    };

    fields = (
      <BriefFields
        text={draft}
        busy={busy}
        emptyQuestion={emptyQuestion}
        questionRef={fieldRef}
        onChange={changeField}
        onKeyDown={onKeyDown}
      />
    );

    actions = (
      <>
        <ApprovalButton
          label={t('decision.launchEdited')}
          variant="default"
          pressed={pressed === 'launchEdited'}
          busy={busy}
          onClick={launchEdited}
        />
        <ApprovalButton
          label={t('decision.cancelEdit')}
          variant="outline"
          pressed={false}
          busy={busy}
          onClick={cancel}
        />
      </>
    );
  }

  return (
    <WaitingCard
      label={t('decision.groupBrief', { question: brief.text.question })}
      confirmation={confirmation}
      state={draft === null ? 'open' : 'editing'}
      narrow="row"
      body={
        <>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 className="text-heading font-semibold break-words">
              {t('brief.titleNamed', { name: brief.deepAgent })}
            </h3>
            <BriefRecordLabel deepAgentName={brief.deepAgent} />
          </div>
          {fields}
          {/* Outside the fields, so editing and back keep the one read. */}
          <SelfLearningNote deepAgentName={brief.deepAgent} />
          {failed && <SendFailed />}
        </>
      }
      actions={actions}
    />
  );
}

function BriefView({ text }: { text: BriefText }) {
  const t = useTranslations('agents.brief');
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      {BRIEF_PARTS.map((field) => (
        <div key={field} className="contents">
          <dt className="text-muted-foreground pt-0.5 text-caption font-medium">
            {t(field)}
          </dt>
          <dd className="text-foreground text-ui break-words whitespace-pre-wrap">
            {text[field]}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function BriefFields({
  text,
  busy,
  emptyQuestion,
  questionRef,
  onChange,
  onKeyDown,
}: {
  text: BriefText;
  busy: boolean;
  /** The launch was pressed without a question. */
  emptyQuestion: boolean;
  questionRef: Ref<HTMLTextAreaElement>;
  onChange: (field: BriefField, value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const t = useTranslations('agents');
  const fieldId = useId();
  const errorId = `${fieldId}-question-error`;
  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      {BRIEF_PARTS.map((field) => {
        const id = `${fieldId}-${field}`;
        const invalid = field === 'question' && emptyQuestion;
        return (
          <div key={field} className="flex flex-col gap-1">
            <label
              htmlFor={id}
              className="text-muted-foreground text-caption font-medium"
            >
              {t(`brief.${field}`)}
            </label>
            <Textarea
              id={id}
              ref={field === 'question' ? questionRef : undefined}
              value={text[field]}
              disabled={busy}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => onChange(field, event.target.value)}
              className="min-h-0 text-ui"
            />
            {invalid && (
              <p
                id={errorId}
                className="text-destructive text-caption font-medium"
              >
                {t('decision.emptyQuestion')}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
