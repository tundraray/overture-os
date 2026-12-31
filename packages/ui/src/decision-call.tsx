'use client';

import { useId } from 'react';
import { useTranslations } from 'use-intl';

import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  isCodeRunCall,
  MANAGE_ACTIVITY_TOOL,
  MANAGE_TASK_TOOL,
  ProposeStepsArgsSchema,
  RunCodeConfirmationContentSchema,
  TrackerDeletionContentSchema,
  type Confirmation,
  type RunCodeConfirmationContent,
} from '@overture-os/contracts';

import { type RowValueKey, type ValueRow } from './value-row-format';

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
    return null;
  }

  return content.data;
}

/** The tools that delete a task or an activity: the words of the action and the argument that names the record. */
const DELETIONS: Readonly<
  Record<string, { action: RowValueKey; record: string }>
> = {
  [MANAGE_ACTIVITY_TOOL]: { action: 'deleteActivity', record: 'activity' },
  [MANAGE_TASK_TOOL]: { action: 'deleteTask', record: 'taskId' },
};

/**
 * The deletion of a task or an activity as rows: the action and the title, from the content its `review` gave. Null for
 * any other request and for content outside the contract: the card then shows the raw arguments.
 */
export function deletionRowsOf(
  confirmation: Confirmation,
  labels: Readonly<Record<string, string>>,
): ValueRow[] | null {
  const deletion =
    confirmation.server === null ? DELETIONS[confirmation.tool] : undefined;

  if (deletion === undefined) return null;

  const content = TrackerDeletionContentSchema.safeParse(confirmation.content);
  if (!content.success) return null;

  return [
    {
      key: 'action',
      label: labels.action ?? 'action',
      value: { kind: 'message', key: deletion.action },
    },
    {
      key: deletion.record,
      label: labels[deletion.record] ?? deletion.record,
      value: { kind: 'text', text: content.data.title },
    },
  ];
}

/**
 * The tools a code run can call, one phrase per line "{name} — changes" or "— reads"; the mark is a word, weight only
 * helps. The same in every state of the card.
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
 * The steps of an `agents.action_plan` card; null for any other request. Content
 * outside the contract is warned about, and the card then shows the request as an action, which can still be decided.
 */
export function stepsOf(confirmation: Confirmation): string[] | null {
  if (confirmation.kind !== AGENTS_ACTION_PLAN_CONFIRMATION) return null;

  const content = ProposeStepsArgsSchema.safeParse(confirmation.content);
  if (!content.success) {
    return null;
  }

  return content.data.steps;
}

/**
 * The body of «Proposed steps»: the title from the tool's label, the steps as the agent wrote them in a numbered list,
 * never cut, and the hint under them.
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
