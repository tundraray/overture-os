'use client';

import { useId, useState } from 'react';
import { CircleXIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  QualityDimensionSchema,
  type Assessment,
} from '@overture-os/contracts';
import { DisclosureButton } from '@/components/script-toggle';
import { StateBadge, type StateBadgeState } from '@/components/state-badge';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useOpenAgent } from '@/features/chat/feed/feed-context';
import { cn } from '@/lib/utils';

/** The outcome the caller decided for the answer; `null` — the answer still waits for its assessment. */
export type AnswerOutcome = { state: StateBadgeState; label: string } | null;

/** The agent whose chat is the run, the button's text, and `name` — its accessible name and the opened tab's. */
export type AnswerRun = { agentId: string; label: string; name: string };

/** One answer: its name, its assessment, the outcome the caller gives and the run to open. */
export type ScoredAnswer = {
  /** The answer's name, such as the round of a test or the version of a pair. */
  name: string;
  assessment: Assessment | null;
  outcome: AnswerOutcome;
  /** The run the answer came from; `null` — no run to open. */
  run: AnswerRun | null;
};

export type OneAnswerScoresProps = ScoredAnswer & {
  /** The reason shown when the assessment carries none of its own. */
  reason: string | null;
  /** The accessible name of the scores disclosure. */
  scoresName: string;
};

/** Each pair answer names its critical errors and its reason its own way: "Critical error, version 5: …". */
export type PairAnswer = ScoredAnswer & {
  critical: (text: string) => string;
  reason: (text: string) => string;
};

/**
 * Answer scores, the one-answer variant (design-system answer-scores): the answer line with its quality, the
 * outcome the caller gives and the run button, then the critical errors, the reason and the folded scores table.
 */
export function OneAnswerScores({
  reason,
  scoresName,
  ...answer
}: OneAnswerScoresProps) {
  const t = useTranslations('library.answerScores');
  const { assessment } = answer;
  const reasonText =
    assessment?.kind === 'assessed' || assessment?.kind === 'not_assessed'
      ? assessmentReason(t, assessment, t('notAssessed.judge_ended'))
      : reason;
  return (
    <div className="flex flex-col gap-1">
      <AnswerLine {...answer} />
      {criticalTexts(assessment, t('noResult')).map((text, index) => (
        <CriticalLine
          key={index}
          text={
            assessment?.kind === 'no_result' ? text : t('critical', { text })
          }
        />
      ))}
      {reasonText !== null && (
        <ReasonLine text={t('reason', { text: reasonText })} />
      )}
      <ScoresDisclosure
        name={scoresName}
        columns={[t('score')]}
        assessments={[assessment]}
      />
    </div>
  );
}

/**
 * Answer scores, the pair variant: the base's and the attempt's answer lines, the critical errors of each named by
 * its answer, the reasons, the folded scores table with a column per answer and the pair's numbers.
 */
export function PairScores({
  answers,
  numbers,
  scoresName,
}: {
  answers: readonly [PairAnswer, PairAnswer];
  numbers: string;
  scoresName: string;
}) {
  const t = useTranslations('library.answerScores');
  return (
    <div className="flex flex-col gap-1">
      {answers.map(({ name, assessment, outcome, run }) => (
        <AnswerLine
          key={name}
          name={name}
          assessment={assessment}
          outcome={outcome}
          run={run}
        />
      ))}
      {answers.flatMap(({ name, assessment, critical }) =>
        criticalTexts(assessment, t('noResult')).map((text, index) => (
          <CriticalLine key={`${name}:${index}`} text={critical(text)} />
        )),
      )}
      {answers.map(({ name, assessment, reason }) =>
        assessment?.kind === 'assessed' ||
        assessment?.kind === 'not_assessed' ? (
          <ReasonLine
            key={name}
            text={reason(assessmentReason(t, assessment, t('workEnded')))}
          />
        ) : null,
      )}
      <ScoresDisclosure
        name={scoresName}
        columns={answers.map(({ name }) => name)}
        assessments={answers.map(({ assessment }) => assessment)}
      />
      <p className="text-muted-foreground text-caption tabular-nums">
        {numbers}
      </p>
    </div>
  );
}

type Translate = ReturnType<typeof useTranslations<'library.answerScores'>>;

/** What went critically wrong: the assessment's own words, or "No result" for a run without an answer. */
const criticalTexts = (
  assessment: Assessment | null,
  noResult: string,
): string[] =>
  assessment?.kind === 'assessed'
    ? assessment.critical
    : assessment?.kind === 'no_result'
      ? [noResult]
      : [];

/** The assessment's reason, or why there is none; `ended` names an assessment cut short. */
function assessmentReason(
  t: Translate,
  assessment: Extract<Assessment, { kind: 'assessed' | 'not_assessed' }>,
  ended: string,
): string {
  if (assessment.kind === 'assessed') return assessment.reason;
  return assessment.cause === 'judge_ended'
    ? ended
    : t(`notAssessed.${assessment.cause}`, { reason: assessment.reason });
}

/** The run button: opens the run's chat as a tab. */
function OpenRun({ agentId, label, name }: AnswerRun) {
  const openAgent = useOpenAgent();
  if (openAgent === null) return null;
  return (
    <button
      type="button"
      aria-label={name}
      onClick={(event) => openAgent({ agentId, name }, event.currentTarget)}
      className="text-primary rounded-sm text-caption underline-offset-4 hover:underline"
    >
      {label}
    </button>
  );
}

/** The answer line: name, quality, outcome and run button, read by a screen reader as one phrase. */
function AnswerLine({ name, assessment, outcome, run }: ScoredAnswer) {
  const t = useTranslations('library.answerScores');
  const format = useFormatter();
  const quality =
    assessment?.kind === 'assessed'
      ? format.number(assessment.quality, 'quality')
      : assessment?.kind === 'no_result'
        ? format.number(0, 'quality')
        : '—';
  const outcomeText = outcome?.label ?? t('awaiting');
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="sr-only">
        {t('answerLine', { name, quality, outcome: outcomeText })}
      </span>
      <span aria-hidden className="text-foreground text-ui">
        {name}
      </span>
      <span
        aria-hidden
        className="text-foreground font-mono text-ui tabular-nums"
      >
        {quality}
      </span>
      <span aria-hidden>
        {outcome === null ? (
          <span className="text-muted-foreground text-caption">
            {outcomeText}
          </span>
        ) : (
          <StateBadge state={outcome.state}>{outcome.label}</StateBadge>
        )}
      </span>
      {run !== null && <OpenRun {...run} />}
    </p>
  );
}

function CriticalLine({ text }: { text: string }) {
  return (
    <p className="text-foreground text-ui flex items-start gap-1 break-words whitespace-pre-wrap">
      <CircleXIcon
        aria-hidden
        className="text-destructive mt-0.5 size-3.5 shrink-0"
      />
      {text}
    </p>
  );
}

/** The reason line; the caller puts the "Reason" words in, naming the answer in a pair. */
function ReasonLine({ text }: { text: string }) {
  return (
    <p className="text-foreground text-ui break-words whitespace-pre-wrap">
      {text}
    </p>
  );
}

/** The table's labels wrap so a narrow panel keeps every column in view. */
const WRAP = 'whitespace-normal break-words';

/** "Scores", folded: a row per dimension any of the answers was scored on, in the scale's order, a column per answer. */
function ScoresDisclosure({
  name,
  columns,
  assessments,
}: {
  name: string;
  columns: readonly string[];
  assessments: ReadonlyArray<Assessment | null>;
}) {
  const t = useTranslations('library.answerScores');
  const [open, setOpen] = useState(false);
  const tableId = useId();
  const scored = assessments.map((assessment) =>
    assessment?.kind === 'assessed' ? assessment.scores : {},
  );
  const dimensions = QualityDimensionSchema.options.filter((dimension) =>
    scored.some((scores) => scores[dimension] !== undefined),
  );
  if (dimensions.length === 0) return null;
  return (
    <>
      <span className="self-start">
        <DisclosureButton
          open={open}
          controls={tableId}
          onToggle={() => setOpen((shown) => !shown)}
          label={name}
        >
          {t('scores')}
        </DisclosureButton>
      </span>
      {open && (
        <Table id={tableId}>
          <TableCaption className="sr-only">{t('scoresCaption')}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className={WRAP}>
                {t('dimension')}
              </TableHead>
              {columns.map((column) => (
                <TableHead
                  key={column}
                  scope="col"
                  className={cn(WRAP, 'text-center')}
                >
                  {column}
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
                  {t(`dimensions.${dimension}`)}
                </TableHead>
                {scored.map((scores, index) => (
                  <TableCell
                    key={index}
                    className="text-center font-mono tabular-nums"
                  >
                    {scores[dimension] ?? '—'}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
