'use client';

import { useId } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  type Assessment,
  type AttemptOutcome,
  type TrainingView,
} from '@overture-os/contracts';
import { TrainingStatusLabel } from '@/components/agent-status';
import { DisclosureButton } from '@/components/script-toggle';
import { StateBadge, type StateBadgeState } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import { formatDuration } from '@/i18n/formats';
import { agentPath } from '@/lib/shell-route';
import { PairScores, type AnswerOutcome } from './answer-scores';
import type {
  AttemptLabel,
  AttemptSummary,
  RoundSummary,
} from './round-summary';
import { bestText, checkText, numbersLine, type Translate } from './round-text';
import {
  HEADING,
  TwoLines,
  useQuality,
  useUsdAmount,
  VersionChanges,
} from './training-parts';

type Attempt = TrainingView['attempts'][number];
const SUBHEADING = 'text-foreground text-ui font-medium';
const CARD = 'border-border bg-card flex flex-col gap-1 rounded-md border p-4';

/** The employee's choice of which attempts are open, by round and attempt number; absent — not chosen yet. */
export type OpenedAttempts = Readonly<Record<string, boolean>>;

/**
 * "Attempts" of the training tab (training-attempt.md): a block per attempt of the latest round by number, then the
 * attempt still waiting for its version. The tab holds the employee's open/closed choice, so a re-read keeps it;
 * until the employee chooses, a running attempt is open and, once the round ended, the main button's attempt.
 */
export function TrainingAttempts({
  view,
  summary,
  mainButton,
  opened,
  onToggle,
  onActivate,
}: {
  view: TrainingView;
  summary: RoundSummary;
  /** The attempt whose "Make active" is the result's main button, so its head has none; `null` — no main button. */
  mainButton: number | null;
  opened: OpenedAttempts;
  onToggle: (key: string, open: boolean) => void;
  onActivate: (attempt: number) => void;
}) {
  const t = useTranslations('library.attempt');
  const running = view.status === 'running';
  const preparing = running ? view.openAttempt : null;
  if (view.attempts.length === 0 && preparing === null) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className={HEADING}>{t('list')}</h2>
      {view.attempts.map((attempt) => {
        const key = `${view.round}:${attempt.number}`;
        const line = summary.attempts.find(
          ({ number }) => number === attempt.number,
        );
        if (line === undefined) return null;
        const going = running && attempt.outcome === null;
        const open =
          opened[key] ?? (!running && attempt.number === summary.main);
        return (
          <AttemptBlock
            key={key}
            view={view}
            attempt={attempt}
            line={line}
            open={going || open}
            onToggle={going ? null : () => onToggle(key, !open)}
            onActivate={
              attempt.canActivate &&
              summary.activated === null &&
              attempt.number !== mainButton
                ? () => onActivate(attempt.number)
                : null
            }
          />
        );
      })}
      {preparing !== null && (
        <article
          aria-label={t('title', { number: preparing })}
          className={CARD}
        >
          <AttemptHead
            number={preparing}
            title={t('title', { number: preparing })}
            label={{ kind: 'running' }}
          />
          <p className="text-muted-foreground text-caption">{t('preparing')}</p>
        </article>
      )}
    </section>
  );
}

/** The title with the attempt's badge to its right, wrapping under it on a narrow panel. */
function AttemptHead({
  id,
  number,
  title,
  label,
}: {
  id?: string;
  number: number;
  title: string;
  label: AttemptLabel;
}) {
  const t = useTranslations('library.attempt');
  const badge = (state: StateBadgeState, text: string) => (
    <StateBadge state={state}>{text}</StateBadge>
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      {/* Focus lands here after the attempt is activated, as its button leaves. */}
      <h3
        id={id}
        tabIndex={-1}
        data-attempt-heading={number}
        className={HEADING}
      >
        {title}
      </h3>
      {label?.kind === 'running' && (
        <TrainingStatusLabel status="running" capped={false} reason={null} />
      )}
      {label?.kind === 'best' && badge('ok', bestText(t, label.badge))}
      {label?.kind === 'not_better' && badge('neutral', t('badge.not_better'))}
      {label?.kind === 'failed_check' &&
        badge('failed', t('badge.failed_check'))}
      {label?.kind === 'not_judged' && badge('off', t('badge.not_judged'))}
    </div>
  );
}

/**
 * One attempt: the head — title, badge, check line and numbers line — always visible, the details — hypothesis,
 * changes, numbers and tasks — open by choice; a running attempt has them open without a disclosure.
 */
function AttemptBlock({
  view,
  attempt,
  line,
  open,
  onToggle,
  onActivate,
}: {
  view: TrainingView;
  attempt: Attempt;
  line: AttemptSummary;
  open: boolean;
  /** `null` — a running attempt, whose details stay open. */
  onToggle: (() => void) | null;
  /** `null` — the head has no "Make active". */
  onActivate: (() => void) | null;
}) {
  const t = useTranslations('library.attempt');
  const tTraining = useTranslations('library.training');
  const format = useFormatter();
  const usd = useUsdAmount();
  const headingId = useId();
  const detailsId = useId();
  const quality = useQuality();
  const { outcome } = attempt;

  return (
    <article aria-labelledby={headingId} className={CARD}>
      <AttemptHead
        id={headingId}
        number={attempt.number}
        title={t('titleVersion', {
          number: attempt.number,
          version: attempt.version,
        })}
        label={line.label}
      />
      {line.check !== null && (
        <p className="text-foreground text-ui break-words">
          {checkText(t, line.check, {
            quality,
            usd,
            baseVersion: view.baseVersion,
          })}
        </p>
      )}
      {outcome !== null && (
        <p className="text-muted-foreground text-caption tabular-nums">
          {numbersLine(t, outcome, usd)}
        </p>
      )}
      {attempt.activatedAt !== null && (
        <p className="text-muted-foreground text-caption">
          {tTraining('activeSince', {
            at: format.dateTime(new Date(attempt.activatedAt), 'dayTime'),
          })}
        </p>
      )}
      {onActivate !== null && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          aria-label={t('activateName', { number: attempt.number })}
          onClick={onActivate}
        >
          {tTraining('activate')}
        </Button>
      )}
      {onToggle !== null && (
        <span className="self-start">
          <DisclosureButton
            open={open}
            controls={detailsId}
            onToggle={onToggle}
            label={t(open ? 'collapseName' : 'detailsName', {
              number: attempt.number,
            })}
          >
            {t(open ? 'collapse' : 'details')}
          </DisclosureButton>
        </span>
      )}
      {open && (
        <div id={detailsId} className="mt-3 flex flex-col gap-4">
          {attempt.hypothesis !== null && (
            <section className="flex flex-col gap-1">
              <h4 className={SUBHEADING}>{t('hypothesis')}</h4>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                {(
                  ['observation', 'change', 'expectedEffect', 'risk'] as const
                ).map((part) => (
                  <div key={part} className="contents">
                    <dt className="text-muted-foreground text-caption leading-5">
                      {t(`hypothesisParts.${part}`)}
                    </dt>
                    <dd className="text-foreground text-ui break-words whitespace-pre-wrap">
                      {attempt.hypothesis?.[part]}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <VersionChanges
            base={view.base}
            proposed={attempt.texts}
            heading={t('changes')}
            level={4}
            newSkillNote={t('newSkillNote')}
          />
          {outcome !== null && <NumbersTable outcome={outcome} />}
          {view.tasks.length > 0 && (
            <AttemptTasks view={view} attempt={attempt} />
          )}
        </div>
      )}
    </article>
  );
}

type NumbersRow =
  | 'quality'
  | 'solved'
  | 'costPerSolved'
  | 'cost'
  | 'inputTokens'
  | 'outputTokens'
  | 'modelCalls'
  | 'toolCalls'
  | 'time'
  | 'errors';

const errorsOf = (errors: AttemptOutcome['base']['errors']): number =>
  Object.values(errors).reduce((total, count) => total + count, 0);

/** "Numbers": a row per measure, the base's value → the attempt's, with the difference where it is shown. */
function NumbersTable({ outcome }: { outcome: AttemptOutcome }) {
  const t = useTranslations('library.attempt');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const usd = useUsdAmount();
  const quality = useQuality();
  const { base, attempt } = outcome;
  const value = (number: number | null, show: (n: number) => string) =>
    number === null ? t('undefined') : show(number);
  const count = (number: number) => format.number(number);
  const diff = (
    before: number | null,
    after: number | null,
    [less, more]: readonly [
      'fewer' | 'cheaper' | 'faster',
      'more' | 'dearer' | 'slower',
    ],
  ): string[] => {
    if (before === null || after === null || before === 0)
      return [t('undefined')];
    const change = after / before - 1;
    const percent = Math.round(Math.abs(change) * 100);
    if (percent === 0) return [];
    return [t(`diff.${change < 0 ? less : more}`, { percent })];
  };
  const row = (
    key: NumbersRow,
    before: string,
    after: string,
    difference: string[] = [],
  ) => ({
    key,
    name: t(`rows.${key}`),
    cells: [t('beforeAfter', { before, after }), ...difference],
  });
  const tokens = ['fewer', 'more'] as const;
  return (
    <section className="flex flex-col gap-1">
      <h4 className={SUBHEADING}>{t('numbersTitle')}</h4>
      <TwoLines
        caption={t('numbersTitle')}
        rows={[
          row(
            'quality',
            quality(outcome.baseQuality),
            quality(outcome.quality),
          ),
          row('solved', count(base.solved), count(attempt.solved)),
          row(
            'costPerSolved',
            value(base.costPerSolved, usd),
            value(attempt.costPerSolved, usd),
            diff(base.costPerSolved, attempt.costPerSolved, [
              'cheaper',
              'dearer',
            ]),
          ),
          row('cost', usd(base.costUsd), usd(attempt.costUsd)),
          row(
            'inputTokens',
            count(base.inputTokens),
            count(attempt.inputTokens),
            diff(base.inputTokens, attempt.inputTokens, tokens),
          ),
          row(
            'outputTokens',
            count(base.outputTokens),
            count(attempt.outputTokens),
            diff(base.outputTokens, attempt.outputTokens, tokens),
          ),
          row('modelCalls', count(base.modelCalls), count(attempt.modelCalls)),
          row('toolCalls', count(base.toolCalls), count(attempt.toolCalls)),
          row(
            'time',
            formatDuration(tFormats, base.durationMs),
            formatDuration(tFormats, attempt.durationMs),
            diff(base.durationMs, attempt.durationMs, ['faster', 'slower']),
          ),
          row(
            'errors',
            count(errorsOf(base.errors)),
            count(errorsOf(attempt.errors)),
          ),
        ]}
      />
    </section>
  );
}

/** A pair answer's badge: by its assessment, then by whether the pair counts it solved; `null` — awaiting. */
function pairOutcome(
  t: Translate,
  assessment: Assessment | null,
  solved: boolean | undefined,
): AnswerOutcome {
  if (assessment === null) return null;
  if (assessment.kind === 'not_assessed')
    return { state: 'off', label: t('outcome.not_judged') };
  if (assessment.kind === 'no_result' || assessment.critical.length > 0)
    return { state: 'failed', label: t('outcome.critical') };
  if (solved === undefined) return null;
  return solved
    ? { state: 'ok', label: t('outcome.solved') }
    : { state: 'off', label: t('outcome.not_solved') };
}

/** "Tasks": the round's tasks in order, each the base's and the attempt's answers as a pair. */
function AttemptTasks({
  view,
  attempt,
}: {
  view: TrainingView;
  attempt: Attempt;
}) {
  const t = useTranslations('library.attempt');
  const usd = useUsdAmount();
  type Replay = TrainingView['tasks'][number]['replay'];
  const runOf = (replay: Replay, task: number, version: number) =>
    replay === null
      ? null
      : {
          href: agentPath(replay.conversationId),
          label: t('replay'),
          accessibleName: t('replayName', { task, version }),
        };
  const side = (replay: Replay, show: (r: NonNullable<Replay>) => string) =>
    replay === null ? '—' : show(replay);
  return (
    <section className="flex flex-col gap-1">
      <h4 className={SUBHEADING}>{t('tasks')}</h4>
      <ol
        aria-label={t('tasks')}
        className="divide-border flex flex-col divide-y"
      >
        {view.tasks.map((task, index) => {
          const number = index + 1;
          const pair = attempt.pairs[index];
          const replay = pair?.replay ?? null;
          return (
            <li key={index} className="flex gap-2 py-3">
              <span className="text-muted-foreground font-mono text-caption leading-5 tabular-nums">
                {number}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="text-foreground text-ui break-words whitespace-pre-wrap">
                  {task.task ?? ''}
                </p>
                <PairScores
                  answers={[
                    {
                      name: t('version', { version: view.baseVersion }),
                      assessment: pair?.base ?? null,
                      outcome: pairOutcome(
                        t,
                        pair?.base ?? null,
                        pair?.solved?.base,
                      ),
                      run: runOf(task.replay, number, view.baseVersion),
                      critical: (text) =>
                        t('criticalVersion', {
                          version: view.baseVersion,
                          text,
                        }),
                      reason: (text) =>
                        t('reasonVersion', {
                          version: view.baseVersion,
                          text,
                        }),
                    },
                    {
                      name: t('title', { number: attempt.number }),
                      assessment: pair?.attempt ?? null,
                      outcome: pairOutcome(
                        t,
                        pair?.attempt ?? null,
                        pair?.solved?.attempt,
                      ),
                      run: runOf(replay, number, attempt.version),
                      critical: (text) =>
                        t('criticalAttempt', { number: attempt.number, text }),
                      reason: (text) =>
                        t('reasonAttempt', { number: attempt.number, text }),
                    },
                  ]}
                  numbers={t('pairNumbers', {
                    callsBefore: side(task.replay, (r) => String(r.toolCalls)),
                    callsAfter: side(replay, (r) => String(r.toolCalls)),
                    costBefore: side(task.replay, (r) => usd(r.costUsd)),
                    costAfter: side(replay, (r) => usd(r.costUsd)),
                  })}
                  scoresName={t('scoresName', { task: number })}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
