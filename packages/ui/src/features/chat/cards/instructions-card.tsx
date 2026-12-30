'use client';

import { useId, useState, type ReactNode, type RefObject } from 'react';
import { useTranslations } from 'use-intl';

import {
  INSTRUCTIONS_MAX_LENGTH,
  SetPersonalInstructionsArgsSchema,
  type DecisionRequest,
} from '@overture-os/contracts';

import { useLogger } from '../../../app-platform';
import { ApprovalButton } from '../../../approval-card';
import {
  ErrorLine,
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../card-parts';
import { Counter, textOverflow } from '../../../documents/form-parts';
import { Textarea } from '../../../textarea';

type Pressed = 'save' | 'saveEdited' | 'reject';

const REJECT: DecisionRequest = { approve: false };

/**
 * PI-01 "How to work with me" (UXRD Screen 2, MC-6; design-web.md KD-8, Flow 4) in the waiting stack: the card of an
 * `identity.instructions` decision. Buttons and editing are the brief's; the body is the instruction field in its card
 * variant. How the save ended shows on the call's row in the feed.
 */
export function InstructionsCard({ confirmation, onDecide }: WaitingCardProps) {
  const logger = useLogger();
  const t = useTranslations('agents.instructions');
  const tAgents = useTranslations('agents');
  const titleId = useId();
  const content = SetPersonalInstructionsArgsSchema.safeParse(
    confirmation.content,
  );
  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    Pressed,
    DecisionRequest
  >(onDecide);
  const [tooLong, setTooLong] = useState(false);
  const { draft, setDraft, fieldRef, editButtonRef, start, cancel, onKeyDown } =
    useCardEdit<string>({
      busy,
      onCancel: () => {
        clearFailure();
        setTooLong(false);
      },
    });

  if (!content.success) {
    logger.error('[web-feed] instructions card outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const text = content.data.text;

  const editing = draft !== null;
  const send = (which: Pressed, decision: DecisionRequest): void => {
    // The log names the card and the action, never the text (Security Considerations).
    logger.info('[web-feed] instructions card decision', {
      decisionId: confirmation.decisionId,
      action: which,
    });
    void decide(which, decision);
  };
  const saveEdited = (): void => {
    if (busy || draft === null) return;
    // The over-the-limit state: the request must not go out, the focus goes to the field.
    if (textOverflow(draft, INSTRUCTIONS_MAX_LENGTH) > 0) {
      setTooLong(true);
      fieldRef.current?.focus();
      return;
    }
    send('saveEdited', { approve: true, args: { text: draft } });
  };

  const title = t('title');
  return (
    <WaitingCard
      label={tAgents('decision.groupAction', { tool: title })}
      confirmation={confirmation}
      state={editing ? 'editing' : 'open'}
      narrow="column"
      onKeyDown={editing ? onKeyDown : undefined}
      body={
        <>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 id={titleId} className="text-heading font-semibold">
              {title}
            </h3>
            <p className="text-muted-foreground text-caption font-medium">
              {t('description')}
            </p>
          </div>
          <InstructionCardField
            limit={INSTRUCTIONS_MAX_LENGTH}
            text={text}
            draft={editing ? draft : null}
            onDraftChange={(next) => {
              setDraft(next);
              setTooLong(false);
            }}
            fieldRef={fieldRef}
            tooLong={tooLong}
            busy={busy}
            labelledBy={titleId}
            emptyText={t('empty')}
            placeholder={t('placeholder')}
          />
          {failed && <ErrorLine>{tAgents('decision.sendFailed')}</ErrorLine>}
        </>
      }
      actions={
        editing ? (
          <>
            <ApprovalButton
              label={t('saveEdited')}
              variant="default"
              pressed={pressed === 'saveEdited'}
              busy={busy}
              onClick={saveEdited}
            />
            <ApprovalButton
              label={t('cancel')}
              variant="outline"
              pressed={false}
              busy={busy}
              onClick={cancel}
            />
          </>
        ) : (
          <>
            <ApprovalButton
              label={t('save')}
              variant="default"
              pressed={pressed === 'save'}
              busy={busy}
              onClick={() => send('save', { approve: true, args: { text } })}
            />
            <ApprovalButton
              label={t('edit')}
              variant="outline"
              pressed={false}
              busy={busy}
              onClick={() => {
                clearFailure();
                start(text);
              }}
              buttonRef={(element) => {
                editButtonRef.current = element;
              }}
            />
            <ApprovalButton
              label={t('reject')}
              variant="ghost"
              pressed={pressed === 'reject'}
              busy={busy}
              onClick={() => send('reject', REJECT)}
            />
          </>
        )
      }
    />
  );
}

/** The field error "Shorten the text by …" under the field. */
export function InstructionOverflowError({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="text-caption text-destructive font-medium">
      {children}
    </p>
  );
}

type CardFieldProps = {
  /** The longest text, in characters. */
  limit: number;
  /** The text the card shows while it waits or once decided. */
  text: string;
  /** The text while editing; null outside it, and the field is then the text itself. */
  draft: string | null;
  onDraftChange: (draft: string) => void;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** "Save with edits" found the draft over the limit. */
  tooLong: boolean;
  busy: boolean;
  /** The card's heading: the field's name. */
  labelledBy: string;
  /** The line in place of an empty text. */
  emptyText: string;
  placeholder: string;
};

/**
 * The card variant (instruction-field.md, Variants): parts 3 and 4 inside the card of a personal instruction. The card
 * owns the draft, the buttons and the outcome; this draws the text or the field and the counter.
 */
function InstructionCardField({
  limit,
  text,
  draft,
  onDraftChange,
  fieldRef,
  tooLong,
  busy,
  labelledBy,
  emptyText,
  placeholder,
}: CardFieldProps) {
  const t = useTranslations('common.instructionField');
  const id = useId();
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  if (draft === null) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        {text === '' ? (
          <p className="text-muted-foreground text-body">{emptyText}</p>
        ) : (
          <p className="text-foreground text-ui break-words whitespace-pre-wrap">
            {text}
          </p>
        )}
        <Counter id={counterId} left={limit - text.length} />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Textarea
        ref={fieldRef}
        value={draft}
        disabled={busy}
        placeholder={placeholder}
        aria-labelledby={labelledBy}
        aria-invalid={tooLong || undefined}
        aria-describedby={tooLong ? `${counterId} ${errorId}` : counterId}
        onChange={(event) => onDraftChange(event.target.value)}
        className="min-h-0 text-ui"
      />
      <Counter id={counterId} left={limit - draft.length} />
      {tooLong && (
        <InstructionOverflowError id={errorId}>
          {t('cut', { count: textOverflow(draft, limit) })}
        </InstructionOverflowError>
      )}
    </div>
  );
}
