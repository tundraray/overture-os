'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import {
  RunCodeConfirmationContentSchema,
  AGENTS_ACTION_PLAN_CONFIRMATION,
  isCodeRunCall,
  MANAGE_TASK_TOOL,
  ProposeStepsArgsSchema,
  TaskConfirmationContentSchema,
  type Confirmation,
  type RunCodeConfirmationContent,
} from '@overture-os/contracts';
import { type ValueRow } from '@/features/chat/cards/value-row-format';
import { logger } from '@/lib/logger';

type CanCall = RunCodeConfirmationContent['canCall'];

/**
 * What a code run's request shows beside its arguments: the "Can call" list in the order the platform gave it and
 * the saved script, when the call runs one; null for any other request and for content outside the contract — such
 * a run does not start.
 */
export function runCodeContentOf(
  confirmation: Confirmation,
): RunCodeConfirmationContent | null {
  if (!isCodeRunCall(confirmation.tool, confirmation.server)) return null;
  const content = RunCodeConfirmationContentSchema.safeParse(
    confirmation.content,
  );
  if (!content.success) {
    logger.warn('[web-feed] code run confirmation outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  return content.data;
}

/**
 * A `manage_task` delete or delegation as rows (tracker-chat design-extras.md, «Содержимое карточки подтверждения»):
 * the action, the task, the count of its subtasks or the agent and the note, from the content its `review` gave. Null
 * for any other request and for content outside the contract: the card then shows the raw arguments.
 */
export function taskRowsOf(
  confirmation: Confirmation,
  labels: Readonly<Record<string, string>>,
  subtasksLabel: string,
): ValueRow[] | null {
  if (confirmation.tool !== MANAGE_TASK_TOOL || confirmation.server !== null)
    return null;
  const content = TaskConfirmationContentSchema.safeParse(confirmation.content);
  if (!content.success) {
    logger.warn('[web-feed] task confirmation outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const card = content.data;
  const text = (key: string, label: string, value: string): ValueRow => ({
    key,
    label,
    value: { kind: 'text', text: value },
  });
  const head: ValueRow[] = [
    {
      key: 'action',
      label: labels.action ?? 'action',
      value: { kind: 'message', key: `taskCard.${card.action}` },
    },
    text('taskId', labels.taskId ?? 'taskId', card.title),
  ];
  if (card.action === 'delete')
    return card.subtasks === 0
      ? head
      : [...head, text('subtasks', subtasksLabel, String(card.subtasks))];
  return [
    ...head,
    {
      key: 'agentId',
      label: labels.agentId ?? 'agentId',
      value:
        card.agent === null
          ? { kind: 'message', key: 'taskCard.chatAgent' }
          : { kind: 'text', text: card.agent },
    },
    ...(card.note === null
      ? []
      : [text('note', labels.note ?? 'note', card.note)]),
  ];
}

/**
 * Part 8 of decision-card.md: the tools a code run can call, one phrase per line "{name} — changes" or
 * "— reads"; the mark is a word, weight only helps. The same in every state of the card (KD-7).
 */
export function CanCallList({ items }: { items: CanCall }) {
  const t = useTranslations('agents.runCode.canCall');
  const titleId = useId();
  return (
    <div data-slot="can-call" className="flex flex-col gap-1">
      <p
        id={titleId}
        className="text-muted-foreground text-caption font-medium"
      >
        {t('title')}
      </p>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-body">{t('none')}</p>
      ) : (
        <>
          <ul aria-labelledby={titleId} className="flex flex-col gap-0.5">
            {items.map(({ name, changes }) => (
              <li key={name} className="text-ui">
                <span className="text-foreground font-mono text-ui break-all">
                  {name}
                </span>
                {' — '}
                <span
                  className={
                    changes
                      ? 'text-foreground font-medium'
                      : 'text-muted-foreground'
                  }
                >
                  {t(changes ? 'changes' : 'reads')}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-caption font-medium">
            {t('note')}
          </p>
        </>
      )}
    </div>
  );
}

/**
 * The steps of an `agents.action_plan` card (`content.steps`, turn-context KD-3); null for any other request. Content
 * outside the contract is warned about, and the card then shows the request as an action, which can still be decided.
 */
export function stepsOf(confirmation: Confirmation): string[] | null {
  if (confirmation.kind !== AGENTS_ACTION_PLAN_CONFIRMATION) return null;
  const content = ProposeStepsArgsSchema.safeParse(confirmation.content);
  if (!content.success) {
    logger.warn('[web-feed] action plan confirmation outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  return content.data.steps;
}

/**
 * The body of «Proposed steps» (decision-card.md, Variants; UXRD TC-03): the title from the tool's label, the steps
 * as the agent wrote them in a numbered list, never cut, and the MC-5 hint under them.
 */
export function StepsBody({
  title,
  steps,
}: {
  title: string;
  steps: string[];
}) {
  const t = useTranslations('agents.actionPlan');
  return (
    <>
      <h3 className="text-heading font-semibold break-words">{title}</h3>
      <ol className="marker:text-muted-foreground flex list-decimal flex-col gap-1 ps-5 marker:text-caption marker:tabular-nums">
        {steps.map((step, index) => (
          <li
            key={index}
            className="text-foreground text-ui break-words whitespace-pre-wrap"
          >
            {step}
          </li>
        ))}
      </ol>
      <p className="text-muted-foreground text-caption font-medium">
        {t('hint')}
      </p>
    </>
  );
}
