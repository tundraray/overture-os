'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  QualityDimensionSchema,
  type ComparisonKey,
  type TrainingView,
} from '@overture-os/contracts';

import { formatRecordModel } from '../../lib';

import { AnswerLine, CriterionAnswers, CriticalErrors } from './answer-line';
import { MeasureLine, MeasureRow, rowOf, SPEND_KEYS } from './measures';
import { CAPTION, HEADING, PART, TEXT } from './styles';
import {
  criterionAnswer,
  sidesOf,
  taskSides,
  versionOf,
  type CheckTask,
  type TaskKind,
  type TaskSide,
  type VersionItem,
} from './training-items';

/**
 * A version against the one it was compared with: the criteria with everything not met, the scores by dimension and the
 * spend. Whether a line is better or worse is the server's word.
 */
export function VersionComparison({
  view,
  item,
  kind,
}: {
  view: TrainingView;
  item: VersionItem;
  kind: TaskKind;
}) {
  const t = useTranslations('library.check');
  const tTraining = useTranslations('library.training');
  const tFormats = useTranslations('formats');
  const { check, comparison } = item;
  const { version, unverified } = comparison;
  const { compareWith } = check;
  const { model } = versionOf(view, version).texts;

  const baseModel =
    compareWith === null ? model : versionOf(view, compareWith).texts.model;

  const rows = (keys: readonly ComparisonKey[]): ReactNode[] =>
    keys.flatMap((key) => {
      const row = rowOf(comparison, key);
      return row === undefined
        ? []
        : [
            <MeasureRow
              key={key}
              row={row}
              comparison={comparison}
              compareWith={compareWith}
            />,
          ];
    });

  const scores = rows(QualityDimensionSchema.options);
  const critical = rowOf(comparison, 'critical');

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className={HEADING}>
          {compareWith === null
            ? t('version', { version })
            : t('title', { version, compared: compareWith })}
        </h2>
        {version === view.activeVersion && (
          <p className={CAPTION}>{tTraining('active')}</p>
        )}
        <p className={CAPTION}>
          {t('summary', {
            number: check.number,
            count: comparison.tasks,
            kind,
            compared: compareWith === null ? 'no' : 'yes',
          })}
        </p>
        {check.tasks.map(
          ({ excluded }, index) =>
            excluded !== null && (
              <p key={index} className={CAPTION}>
                {t('excluded', { kind, number: index + 1, reason: excluded })}
              </p>
            ),
        )}
        {model !== baseModel && (
          <p className={TEXT}>
            {tTraining('agentModel', {
              before: formatRecordModel(tFormats, baseModel),
              after: formatRecordModel(tFormats, model),
            })}
          </p>
        )}
      </div>
      <h3 className={PART}>{t('criteria')}</h3>
      <ul>
        {rows(['criteria'])}
        {(unverified.version > 0 || (unverified.base ?? 0) > 0) && (
          <MeasureLine
            name={t('unverified')}
            value={
              unverified.base === null
                ? String(unverified.version)
                : `${unverified.base} → ${unverified.version}`
            }
          />
        )}
        {critical !== undefined &&
          (critical.version > 0 || (critical.base ?? 0) > 0) &&
          rows(['critical'])}
      </ul>
      <div className="flex flex-col gap-3 empty:hidden">
        {check.tasks.map(
          (task, index) =>
            task.excluded === null && (
              <TaskNotMet
                key={index}
                task={task}
                number={index + 1}
                kind={kind}
                sides={taskSides(task, sidesOf(item))}
              />
            ),
        )}
      </div>
      <h3 className={PART}>{t('quality')}</h3>
      {scores.length === 0 ? (
        <p className={TEXT}>{t('noScores')}</p>
      ) : (
        <ul>{scores}</ul>
      )}
      <h3 className={PART}>{t('spend')}</h3>
      <ul>{rows(SPEND_KEYS)}</ul>
      <p className={CAPTION}>{t('costNote')}</p>
    </section>
  );
}

/**
 * What of one task a side did not meet or could not be checked on: a run without an answer and a failed assessment
 * once, then the criteria, then the critical errors.
 */
function TaskNotMet({
  task,
  number,
  kind,
  sides,
}: {
  task: CheckTask;
  number: number;
  kind: TaskKind;
  sides: readonly TaskSide[];
}) {
  const t = useTranslations('library.check');

  const assessed = sides.filter(
    ({ assessment }) => assessment?.kind === 'assessed',
  );

  return (
    <>
      {sides.map(({ version, assessment }) => {
        if (assessment === null || assessment.kind === 'assessed') return null;

        const failed = assessment.kind === 'failed';
        return (
          <div key={version} className="flex flex-col gap-0.5">
            <AnswerLine answer={failed ? 'unverifiable' : 'not_met'}>
              {t(failed ? 'failedOf' : 'noAnswerOf', { kind, number })}
            </AnswerLine>
            <p className={TEXT}>
              {t(failed ? 'failedText' : 'noAnswerText', {
                version,
                reason: assessment.reason,
                count: task.criteria.length,
              })}
            </p>
          </div>
        );
      })}
      {task.criteria.map((_, index) => {
        const answers = assessed.flatMap(
          ({ assessment }) => criterionAnswer(assessment, index)?.answer ?? [],
        );

        // The selected version stands last, so the entry is named by its answer.
        const shown = answers.at(-1);
        return shown === undefined ||
          answers.every((answer) => answer === 'met') ? null : (
          <div key={index} className="flex flex-col gap-0.5">
            <AnswerLine answer={shown}>
              {t('answerOf', { answer: t(`answer.${shown}`), kind, number })}
            </AnswerLine>
            <CriterionAnswers task={task} index={index} sides={assessed} />
          </div>
        );
      })}
      <CriticalErrors
        label={t('criticalOf', { kind, number })}
        sides={assessed}
      />
    </>
  );
}
