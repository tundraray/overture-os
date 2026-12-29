'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { libraryApi, describeApiError, recordPath } from '@overture-os/client';
import type {
  ConversationTraining,
  TestRunView,
  TrainingView,
} from '@overture-os/contracts';
import { Button } from '../../button';
import { TrainingStatusLabel } from '../../agent-status';
import { TabReloadError } from '../../tab-state';
import { selectedPillElement } from '../../workspace-panel';
import { type Resource, useResource } from '../../use-resource';
import { useReloadOnThreadChange } from '../../session-task-list';
import { useLiveRecord } from '../library/record-label';
import { ShellLink } from '../../shell-link';
import {
  describeLibraryError,
  isHiddenFromViewer,
} from '../library/library-errors';
import { useConversationFeed } from '../../lib/shell/main-view-state';
import { ConfirmDialog } from '../../confirm-dialog';
import { FormError } from '../../form-feedback';
import { useReadErrors } from '../../read-errors';
import { useLogger } from '../../app-platform';
import { DeleteRecordDialog } from '../library/delete-record-dialog';
import { RecordSkeleton } from '../library/record-skeleton';
import { TestRunRounds } from './test-run-rounds';
import { ActivateAttemptDialog } from './activate-attempt-dialog';
import { TrainingAttempts, type OpenedAttempts } from './training-attempt';
import { RoundResult } from './round-result';
import { roundSummary, type RoundSummary } from './round-summary';
import { PoolProgress, useUsdAmount } from './training-parts';

const CAPTION = 'text-muted-foreground text-caption';
const TEXT = 'text-foreground text-ui whitespace-pre-wrap';
const LINK =
  'text-primary w-fit text-ui font-medium underline-offset-4 hover:underline touch:min-h-10';

/**
 * The tab "Test" / "Training" of the run's own conversation (self-learning UXRD TR-02, create-and-test UXRD
 * CT-04; KD-6): one component — the line "when and from what", the summary and the read states are shared, the middle
 * block is the run's own. Read on open and again on every live change of the conversation (read-on-open).
 */
export function RunTab({
  run,
  threadId,
}: {
  run: NonNullable<ConversationTraining>;
  /** The conversation the tab is in: the chat that started the test run, or the training's own. */
  threadId: string;
}) {
  if (run.testRun)
    return (
      <TestRunTab
        key={run.trainingId}
        testRunId={run.trainingId}
        threadId={threadId}
      />
    );
  if (run.agentId === null) return <NotFound />;
  return (
    <TrainingTab
      key={run.trainingId}
      agentId={run.agentId}
      trainingId={run.trainingId}
    />
  );
}

function useRunView<T>(
  load: () => Promise<T>,
  key: string,
  threadId: string,
): Resource<T> {
  const view = useResource(load, key, 'library', useReadErrors());
  // A failed read keeps listening: the next live change reads again and replaces the error with the run.
  useReloadOnThreadChange(
    isHiddenFromViewer(view.error) ? null : threadId,
    view.reload,
  );
  return view;
}

/**
 * Focus for after a re-read that removes the pressed button: the returned call takes how to find the element, and it
 * takes focus once `reloaded` changes.
 */
function useFocusAfterReload(
  reloaded: unknown,
): (find: () => HTMLElement | null) => void {
  const pending = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    const find = pending.current;
    if (find === null) return;
    pending.current = null;
    find()?.focus();
  }, [reloaded]);
  return (find) => {
    pending.current = find;
  };
}

/** "Not found" for anyone but the starter (FR-15), the error MC-13 with "Retry", the skeleton, then the tab; a failed re-read keeps it under a line with "Retry". */
function RunView<T>({
  view,
  children,
}: {
  view: Resource<T>;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations('library.training');
  if (isHiddenFromViewer(view.error)) return <NotFound />;
  if (view.status === 'error') {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-foreground text-ui">{t('loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={view.reload}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (view.data === undefined) return <RecordSkeleton />;
  return (
    <div className="flex flex-col gap-6">
      {view.error !== undefined && <TabReloadError onRetry={view.reload} />}
      {children(view.data)}
    </div>
  );
}

function NotFound() {
  const t = useTranslations('shell.notice.libraryNotFound');
  return (
    <p className="text-muted-foreground py-6 text-center text-body">
      {t('title')}
    </p>
  );
}

type RunState = Pick<
  TrainingView,
  'status' | 'cappedAt' | 'failureReason' | 'spentUsd' | 'capUsd' | 'pool'
>;

/** Part 1 "Total": status and spend, the run's own lines and buttons, then its course. */
function Summary({
  view,
  progress,
  children,
}: {
  view: RunState;
  progress: string;
  children: ReactNode;
}) {
  const t = useTranslations('library.training');
  const usd = useUsdAmount();
  return (
    <section className="border-border bg-card flex flex-col gap-3 rounded-lg border p-4">
      <p className={`${CAPTION} flex flex-wrap items-center gap-1`}>
        <TrainingStatusLabel
          status={view.status}
          capped={view.cappedAt !== null}
          reason={view.failureReason}
        />
        {`· ${t('spent', { spent: usd(view.spentUsd), cap: usd(view.capUsd) })}`}
      </p>
      {children}
      <PoolProgress
        pool={view.pool}
        ended={view.status !== 'running'}
        label={progress}
      />
    </section>
  );
}

function TrainingTab({
  agentId,
  trainingId,
}: {
  agentId: string;
  trainingId: string;
}) {
  const logger = useLogger();
  const t = useTranslations('library');
  const format = useFormatter();
  const view = useRunView(
    () => libraryApi.training(agentId, trainingId),
    `training:${agentId}:${trainingId}`,
    trainingId,
  );
  // Held above the view's reads, so a re-read keeps which attempts the employee opened or closed.
  const [opened, setOpened] = useState<OpenedAttempts>({});
  // The attempt "Make active" was pressed for; it stays while the dialog closes.
  const [chosen, setChosen] = useState<number | null>(null);
  const [activating, setActivating] = useState(false);
  // After an activation the re-read removes the pressed button: focus goes to the activated attempt's heading.
  const focusAfterReload = useFocusAfterReload(view.data);

  async function activate(attempt: Attempt): Promise<void> {
    try {
      const activated = await libraryApi.activateTraining(
        agentId,
        trainingId,
        attempt.version,
      );
      focusAfterReload(() =>
        document.querySelector<HTMLElement>(
          `[data-attempt-heading="${attempt.number}"]`,
        ),
      );
      toast.success(
        t('training.activated', {
          number: attempt.number,
          version: activated.version,
        }),
      );
    } catch (cause) {
      logger.info('library: training activation refused', {
        outcome: 'refused',
        recordId: agentId,
        trainingId,
        version: attempt.version,
        failure: describeApiError(cause),
      });
      throw cause;
    } finally {
      view.reload();
    }
  }

  const choose = (number: number): void => {
    setChosen(number);
    setActivating(true);
  };

  return (
    <RunView view={view}>
      {(data) => {
        const summary = roundSummary(data);
        const mainButton = mainButtonOf(data, summary);
        const attempt = data.attempts.find(({ number }) => number === chosen);
        return (
          <>
            <div className="flex flex-col gap-1">
              <p className={CAPTION}>
                {t('training.started', {
                  at: format.dateTime(new Date(data.startedAt), 'dayTime'),
                  round: data.round,
                  version: data.baseVersion,
                })}
              </p>
              {data.goal !== null && (
                <p className={`${TEXT} break-words`}>
                  {t('training.goalLine', { text: data.goal })}
                </p>
              )}
              <ShellLink href={recordPath(agentId)} className={LINK}>
                {t('memory.openDeepAgent')}
              </ShellLink>
            </div>
            <TrainingSummary
              view={data}
              summary={summary}
              mainButton={mainButton}
              onActivate={choose}
            />
            <TrainingAttempts
              view={data}
              summary={summary}
              mainButton={mainButton}
              opened={opened}
              onToggle={(key, open) =>
                setOpened((previous) => ({ ...previous, [key]: open }))
              }
              onActivate={choose}
            />
            {attempt !== undefined && (
              <ActivateAttemptDialog
                view={data}
                summary={summary}
                attempt={attempt}
                open={activating}
                onOpenChange={setActivating}
                onConfirm={() => activate(attempt)}
              />
            )}
          </>
        );
      }}
    </RunView>
  );
}

type Attempt = TrainingView['attempts'][number];

/** The attempt of the result's main button: the main attempt of a done round, while no attempt is active. */
function mainButtonOf(
  view: TrainingView,
  summary: RoundSummary,
): number | null {
  if (view.status !== 'done' || summary.activated !== null) return null;
  const main = view.attempts.find(({ number }) => number === summary.main);
  return main?.canActivate === true ? main.number : null;
}

function TrainingSummary({
  view,
  summary,
  mainButton,
  onActivate,
}: {
  view: TrainingView;
  summary: RoundSummary;
  mainButton: number | null;
  onActivate: (attempt: number) => void;
}) {
  const t = useTranslations('library.training');
  const format = useFormatter();
  const { activated } = summary;
  return (
    <Summary view={view} progress={t('progress')}>
      <RoundResult view={view} summary={summary} />
      {activated !== null && (
        <p className={CAPTION}>
          {t('activeAttempt', {
            at: format.dateTime(new Date(activated.at), 'dayTime'),
            number: activated.attempt,
          })}
        </p>
      )}
      {mainButton !== null && (
        <Button
          size="sm"
          className="self-start"
          onClick={() => onActivate(mainButton)}
        >
          {t('activateAttempt', { number: mainButton })}
        </Button>
      )}
      {/* An ended training goes on by a message in its conversation. */}
      {view.status !== 'running' && <p className={TEXT}>{t('continueHint')}</p>}
    </Summary>
  );
}

/** The test run's trainer is the chat's sub-agent: the run re-reads on the chat's live changes. */
function TestRunTab({
  testRunId,
  threadId,
}: {
  testRunId: string;
  threadId: string;
}) {
  const t = useTranslations('library.testRun');
  const format = useFormatter();
  const view = useRunView(
    () => libraryApi.testRun(testRunId),
    `test-run:${testRunId}`,
    threadId,
  );
  return (
    <RunView view={view}>
      {(data) => (
        <>
          <p className={CAPTION}>
            {t('started', {
              at: format.dateTime(new Date(data.startedAt), 'dayTime'),
            })}
          </p>
          <TestRunSummary view={data} reload={view.reload} />
          {data.agent !== null && (
            <TestRunRounds view={data} agent={data.agent} />
          )}
        </>
      )}
    </RunView>
  );
}

type TestRunRound = TestRunView['rounds'][number];

/** A round counts in "Tests passed…" once every test has its verdict in it, or once the run ended. */
const judgedRounds = (view: TestRunView): TestRunView['rounds'] =>
  view.rounds.filter(
    (_, index) =>
      view.phase === 'ended' ||
      view.tests.every((test) => test.rounds[index]?.verdict != null),
  );

/** The test run's summary (CT-04 part 1, CT-05): the passed lines, the library line, each fix's activation, delete. */
function TestRunSummary({
  view,
  reload,
}: {
  view: TestRunView;
  reload: () => void;
}) {
  const logger = useLogger();
  const t = useTranslations('library.testRun');
  const tTraining = useTranslations('library.training');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const feed = useConversationFeed();
  // The fix "Make active" was pressed for; it stays while the dialog closes.
  const [chosen, setChosen] = useState<TestRunRound | null>(null);
  const [activating, setActivating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { agent } = view;
  // The delete dialog reads the agent's library row (KD-6).
  const live = useLiveRecord(agent?.id ?? null);
  // After a delete or an activation the re-read removes the pressed button: focus goes to the tab "Test" (CT-05).
  const focusAfterReload = useFocusAfterReload(view);
  const agentDeleted = agent?.deleted === true;

  const judged = judgedRounds(view);
  const [single] = judged;
  const fixes = agentDeleted
    ? []
    : view.rounds.filter(
        (round) =>
          round.fix > 0 &&
          (round.canActivate ||
            (view.activatedAt !== null &&
              round.version === view.activeVersion)),
      );

  async function activate({ version, fix }: TestRunRound): Promise<void> {
    try {
      await libraryApi.activateTestRun(view.id, version);
      focusAfterReload(selectedPillElement);
      toast.success(t('activated', { fix }));
    } catch (cause) {
      logger.info('library: test run activation refused', {
        outcome: 'refused',
        testRunId: view.id,
        version,
        failure: describeApiError(cause),
      });
      throw cause;
    } finally {
      reload();
    }
  }

  return (
    <Summary view={view} progress={t('progress')}>
      {judged.length === 1 && single !== undefined && (
        <p className={TEXT}>
          {t('passedOne', { passed: single.passed, total: single.total })}
        </p>
      )}
      {judged.length > 1 && (
        <p className={TEXT}>
          {t('passedRounds', {
            rounds: judged
              .map((round) =>
                t('roundPassed', {
                  fix: round.fix,
                  passed: round.passed,
                  total: round.total,
                }),
              )
              .join(', '),
          })}
        </p>
      )}
      {agent === null
        ? view.status !== 'running' && <p className={TEXT}>{t('notCreated')}</p>
        : view.status !== 'running' && (
            <p className={TEXT}>{t(agentDeleted ? 'deleted' : 'inLibrary')}</p>
          )}
      {view.fixSkipped === 'nothing_to_fix' && (
        <p className={TEXT}>
          {view.fixExplanation === null
            ? t('nothingToFixBare')
            : t('nothingToFix', { explanation: view.fixExplanation })}
        </p>
      )}
      {fixes.map((round) => (
        <div
          key={round.versionId}
          className="flex flex-wrap items-center gap-x-3 gap-y-1"
        >
          <span className="text-foreground text-ui">
            {t('round', { fix: round.fix })}
          </span>
          {round.canActivate ? (
            <Button
              size="sm"
              aria-label={t('activateName', { fix: round.fix })}
              onClick={() => {
                setChosen(round);
                setActivating(true);
              }}
            >
              {tTraining('activate')}
            </Button>
          ) : (
            view.activatedAt !== null && (
              <span className={CAPTION}>
                {tTraining('activeSince', {
                  at: format.dateTime(new Date(view.activatedAt), 'dayTime'),
                })}
              </span>
            )
          )}
        </div>
      ))}
      {view.canDelete && live != null && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setDeleting(true)}
        >
          {t('delete')}
        </Button>
      )}
      {chosen !== null && (
        <ConfirmDialog
          open={activating}
          onOpenChange={setActivating}
          title={t('activateTitle', { fix: chosen.fix })}
          body={t('activateBody')}
          confirmLabel={tTraining('activate')}
          onConfirm={() => activate(chosen)}
          renderError={(cause) => (
            <FormError>
              {describeLibraryError(tErrors, cause, { where: 'activate' }).text}
            </FormError>
          )}
        />
      )}
      {live != null && (
        <DeleteRecordDialog
          record={live}
          open={deleting}
          onOpenChange={setDeleting}
          onDeleted={() => {
            focusAfterReload(selectedPillElement);
            reload();
            // The header's "Open agent" follows the conversation's view, which the delete does not re-read.
            void feed?.load();
          }}
        />
      )}
    </Summary>
  );
}
