'use client';

import { ApprovalButton } from '@/components/assistant-ui/elements/approval-card';
import { useId, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  TrainerPlanCardSchema,
  type DecisionRequest,
} from '@overture-os/contracts';
import {
  ErrorLine,
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '@/features/chat/cards/card-parts';
import { Textarea } from '@/components/ui/textarea';
import { useShellServices } from '@/lib/shell/shell-services';
import { logger } from '@/lib/logger';

type Pressed = 'confirm' | 'change';

const HINT_CLASS = 'text-muted-foreground text-caption font-medium';

/**
 * "Plan" (CT-08, MC-16) in the waiting stack: the card of a `trainer.plan` decision — the agent the trainer will create
 * and its tests. "Create and test" confirms the plan; "Change" opens a comment the trainer gets with the refusal.
 */
export function TrainerPlanCard({ confirmation, onDecide }: WaitingCardProps) {
  const t = useTranslations('chat.testRun.plan');
  const tAgents = useTranslations('agents');
  const format = useFormatter();
  const commentId = useId();
  const { currentUser } = useShellServices();
  const capUsd = useStore(
    currentUser,
    (state) => state.user?.trainingCapUsd ?? null,
  );
  const content = TrainerPlanCardSchema.safeParse(confirmation.content);
  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    Pressed,
    DecisionRequest
  >(onDecide);
  const { draft, setDraft, fieldRef, editButtonRef, start, cancel, onKeyDown } =
    useCardEdit<string>({ busy, onCancel: clearFailure });

  if (!content.success) {
    logger.error('[web-feed] trainer plan card outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const plan = content.data;
  const editing = draft !== null;
  const empty = draft === null || draft.trim() === '';

  // The log names the card and the action, never the comment.
  const send = (which: Pressed, comment?: string): void => {
    logger.info('[web-feed] trainer plan card decision', {
      decisionId: confirmation.decisionId,
      action: which,
    });
    void decide(
      which,
      comment === undefined
        ? { approve: true }
        : { approve: false, comment: comment.trim() },
    );
  };
  const sendChange = (): void => {
    if (busy || draft === null) return;
    if (empty) {
      fieldRef.current?.focus();
      return;
    }
    send('change', draft);
  };

  const title = t('title', { name: plan.name });
  const rows: [string, ReactNode][] = [
    [t('what'), plan.description],
    [
      t('servers'),
      plan.servers.length === 0 ? t('noServers') : plan.servers.join(', '),
    ],
    [
      t('tests'),
      <ol key="tests" className="flex list-decimal flex-col gap-1 ps-5">
        {plan.tests.map((test, index) => (
          <li key={index}>
            <p className="whitespace-pre-wrap">{test.task}</p>
            <p className="text-muted-foreground whitespace-pre-wrap">
              {t('expected', { result: test.expected })}
            </p>
          </li>
        ))}
      </ol>,
    ],
  ];
  return (
    <WaitingCard
      label={tAgents('decision.groupAction', { tool: title })}
      confirmation={confirmation}
      state={editing ? 'editing' : 'open'}
      narrow="column"
      onKeyDown={editing ? onKeyDown : undefined}
      body={
        <>
          <h3 className="text-heading font-semibold break-words">{title}</h3>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 max-[30rem]:grid-cols-1">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground pt-0.5 text-caption font-medium">
                  {label}
                </dt>
                <dd className="text-foreground text-ui break-words whitespace-pre-wrap">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          {capUsd !== null && (
            <p className={HINT_CLASS}>
              {t('note', { cap: format.number(capUsd, 'usd') })}
            </p>
          )}
          {editing && (
            <div className="flex flex-col gap-1">
              <label htmlFor={commentId} className={HINT_CLASS}>
                {t('comment')}
              </label>
              <Textarea
                id={commentId}
                ref={fieldRef}
                value={draft}
                disabled={busy}
                onChange={(event) => setDraft(event.target.value)}
                className="min-h-0 text-ui"
              />
            </div>
          )}
          {failed && <ErrorLine>{tAgents('decision.sendFailed')}</ErrorLine>}
        </>
      }
      actions={
        editing ? (
          <>
            <ApprovalButton
              label={t('sendChange')}
              variant="default"
              pressed={pressed === 'change'}
              busy={busy}
              unavailable={empty}
              onClick={sendChange}
            />
            <ApprovalButton
              label={tAgents('decision.cancelEdit')}
              variant="outline"
              pressed={false}
              busy={busy}
              onClick={cancel}
            />
          </>
        ) : (
          <>
            <ApprovalButton
              label={t('confirm')}
              variant="default"
              pressed={pressed === 'confirm'}
              busy={busy}
              onClick={() => send('confirm')}
            />
            <ApprovalButton
              label={t('change')}
              variant="outline"
              pressed={false}
              busy={busy}
              onClick={() => {
                clearFailure();
                start('');
              }}
              buttonRef={(element) => {
                editButtonRef.current = element;
              }}
            />
          </>
        )
      }
    />
  );
}
