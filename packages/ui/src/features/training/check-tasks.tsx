'use client';

import { useId, useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import {
  QualityDimensionSchema,
  type TestVerdict,
} from '@overture-os/contracts';

import {
  DisclosureButton,
  StateBadge,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type StateBadgeState,
} from '../../elements';
import { cn } from '../../lib';
import { useOpenAgent } from '../chat/feed/feed-context';

import { CriterionAnswers, CriticalErrors } from './answer-line';
import { useUsdAmount } from './measures';
import { CAPTION, HEADING, TEXT } from './styles';
import {
  criterionAnswer,
  taskSides,
  type CheckTask,
  type Side,
  type TaskKind,
  type TaskSide,
} from './training-items';

const VERDICT_STATE: Record<TestVerdict, StateBadgeState> = {
  passed: 'ok',
  failed: 'failed',
  unchecked: 'off',
};

/**
 * The tasks that count, under the numbers they have in the check: a line with the run of each version in `rows`, and
 * folded, the criteria, the answers and the scores of `compared`.
 */
export function CheckTasks({
  tasks,
  kind,
  rows,
  compared,
  opensRuns,
}: {
  tasks: readonly CheckTask[];
  kind: TaskKind;
  rows: readonly Side[];
  compared: readonly Side[];
  /** The runs of a deleted agent do not open. */
  opensRuns: boolean;
}) {
  const t = useTranslations('library.check');
  return (
    <section className="flex flex-col gap-2">
      <h2 className={HEADING}>{t('tasks', { kind })}</h2>
      <ol className="divide-border flex flex-col divide-y">
        {tasks.map(
          (task, index) =>
            task.excluded === null && (
              <li key={index} className="flex gap-2 py-2">
                <span
                  aria-hidden
                  className="text-muted-foreground font-mono text-caption leading-5 tabular-nums"
                >
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h3 className={TEXT}>{task.text ?? t('noText')}</h3>
                  {taskSides(task, rows).map((side) => (
                    <RunLine
                      key={side.version}
                      task={task}
                      number={index + 1}
                      kind={kind}
                      side={side}
                      opens={opensRuns}
                    />
                  ))}
                  <TaskNumbers sides={taskSides(task, compared)} />
                  <TaskDetails
                    task={task}
                    name={t('detailsName', { kind, number: index + 1 })}
                    sides={taskSides(task, compared)}
                  />
                </div>
              </li>
            ),
        )}
      </ol>
    </section>
  );
}

/** The run of one version: the criteria met or its state, a test's verdict, the run to open, and why it lacks a result. */
function RunLine({
  task,
  number,
  kind,
  side: { version, check, numbers, assessment, verdict, conversationId },
  opens,
}: {
  task: CheckTask;
  number: number;
  kind: TaskKind;
  side: TaskSide;
  opens: boolean;
}) {
  const t = useTranslations('library.check');
  const tVerdict = useTranslations('library.testRun.verdict');
  const openAgent = useOpenAgent();
  const ended = check.status !== 'running';

  const state = (): string => {
    if (assessment === null) {
      if (ended) return t('notAssessed');

      return t(numbers === null ? 'running' : 'awaiting');
    }
    if (assessment.kind === 'no_answer') return t('noAnswer');
    if (assessment.kind === 'failed') return t('notAssessed');

    return t('metOf', {
      met: assessment.criteria.filter(({ answer }) => answer === 'met').length,
      total: task.criteria.length,
    });
  };

  const shownVerdict =
    verdict ?? (kind === 'test' && ended ? 'unchecked' : null);

  const reasons = (): string[] => {
    if (assessment === null) {
      return shownVerdict === null ? [] : [t('checkStopped')];
    }
    if (assessment.kind === 'no_answer') return [assessment.reason];
    if (assessment.kind === 'failed') {
      return [t('assessmentFailed', { reason: assessment.reason })];
    }

    return shownVerdict === 'unchecked'
      ? task.criteria
          .filter(
            (_, index) =>
              criterionAnswer(assessment, index)?.answer === 'unverifiable',
          )
          .map((criterion) => t('cannotCheck', { criterion }))
      : [];
  };

  const runName = t('openName', { kind, number, version });
  return (
    <>
      <div className="text-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-ui">
        <span>{t('version', { version })}</span>
        <span className="tabular-nums">{state()}</span>
        {shownVerdict !== null && (
          <StateBadge state={VERDICT_STATE[shownVerdict]}>
            {tVerdict(shownVerdict)}
          </StateBadge>
        )}
        {opens && conversationId !== null && (
          <button
            type="button"
            aria-label={runName}
            onClick={(event) =>
              openAgent(
                { agentId: conversationId, name: runName },
                event.currentTarget,
              )
            }
            className="text-primary ms-auto rounded-sm text-caption underline-offset-4 hover:underline"
          >
            {t('open', { kind })}
          </button>
        )}
      </div>
      {reasons().map((reason) => (
        <p key={reason} className={cn(CAPTION, 'break-words')}>
          {reason}
        </p>
      ))}
    </>
  );
}

/** Calls and cost of both versions, once both runs have ended. */
function TaskNumbers({ sides }: { sides: readonly TaskSide[] }) {
  const t = useTranslations('library.check');
  const format = useFormatter();
  const usd = useUsdAmount();
  const [before, after] = sides.map(({ numbers }) => numbers);
  if (before == null || after == null || sides.length > 2) return null;

  return (
    <p className={cn(CAPTION, 'tabular-nums')}>
      {t('numbers', {
        callsBefore: format.number(before.toolCalls),
        callsAfter: format.number(after.toolCalls),
        costBefore: usd(before.costUsd),
        costAfter: usd(after.costUsd),
      })}
    </p>
  );
}

function TaskDetails({
  task,
  name,
  sides,
}: {
  task: CheckTask;
  name: string;
  sides: readonly TaskSide[];
}) {
  const t = useTranslations('library.check');
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return (
    <>
      <span className="self-start">
        <DisclosureButton
          open={open}
          controls={detailsId}
          onToggle={() => setOpen((shown) => !shown)}
          label={name}
        >
          {t('details')}
        </DisclosureButton>
      </span>
      {open && (
        <div id={detailsId} className="flex flex-col gap-3">
          {task.criteria.map((_, index) => (
            <CriterionAnswers
              key={index}
              task={task}
              index={index}
              sides={sides}
            />
          ))}
          <CriticalErrors label={t('critical')} sides={sides} />
          <ScoresTable sides={sides} />
        </div>
      )}
    </>
  );
}

/** The table's labels wrap so a narrow panel keeps every column in view. */
const WRAP = 'whitespace-normal break-words';

/** A row per dimension any of the answers is scored on, in the scale's order, a column per version. */
function ScoresTable({ sides }: { sides: readonly TaskSide[] }) {
  const t = useTranslations('library.check');
  const tMeasures = useTranslations('library.measures.name');

  const scored = sides.map(({ version, assessment }) => ({
    version,
    scores: assessment?.kind === 'assessed' ? assessment.scores : {},
  }));

  const dimensions = QualityDimensionSchema.options.filter((dimension) =>
    scored.some(({ scores }) => scores[dimension] !== undefined),
  );

  if (dimensions.length === 0) return null;

  return (
    <Table>
      <TableCaption className="sr-only">{t('scoresCaption')}</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className={WRAP}>
            {t('dimension')}
          </TableHead>
          {scored.map(({ version }) => (
            <TableHead
              key={version}
              scope="col"
              className={cn(WRAP, 'text-center')}
            >
              {t('version', { version })}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {dimensions.map((dimension) => (
          <TableRow key={dimension}>
            <TableHead
              scope="row"
              className={cn(WRAP, 'text-foreground font-normal')}
            >
              {tMeasures(dimension)}
            </TableHead>
            {scored.map(({ version, scores }) => (
              <TableCell
                key={version}
                className="text-center font-mono tabular-nums"
              >
                {scores[dimension] ?? '—'}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
