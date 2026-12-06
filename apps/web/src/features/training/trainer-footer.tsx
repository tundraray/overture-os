'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'next-intl';
import { SquareIcon } from 'lucide-react';
import type {
  ConversationTraining,
  TestRunSummary,
} from '@overture-os/contracts';
import { useTakeAgent } from '@/features/training/trainer-parts';
import { useReloadOnChange } from '@/components/session-task-list';
import type { SeedTarget } from '@/lib/shell/composer-seed';
import { useShellServices } from '@/lib/shell/shell-services';
import { Button } from '@/components/ui/button';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { libraryApi } from '@/features/library/library-api';
import { describeLibraryError } from '@/features/library/library-errors';
import { useResource } from '@/hooks/use-resource';
import { focusShellTarget } from '@/lib/focus';
import { ModelPicker } from '@/features/chat/thread/model-picker';

/**
 * The footer of a trainer's conversation — a training's or a test run's root (trainer-continue KD-1, TN-01), by
 * `training.closedReason` alone: the composer while it is empty; "The trainer is working" with the model and "Stop";
 * the agent chosen instead; the deleted agent. Focus that was in the field or on "Stop" follows the footer: the field to
 * "Stop", "Stop" to the field, either to the closing line's text (UXRD, Accessibility).
 */
export function TrainerFooter({
  training,
  target,
  composer,
}: {
  training: NonNullable<ConversationTraining>;
  /** The conversation's `composerSeed` target: the model picker stands only where the employee writes. */
  target: SeedTarget | undefined;
  composer: ReactNode;
}) {
  const t = useTranslations('chat');
  const tErrors = useTranslations('errors');
  const feed = useFeed();
  const take = useTakeAgent();
  const forked = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.thread.forkedFrom !== null,
    false,
  );
  const [failure, setFailure] = useState<ReactNode>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const closedRef = useRef<HTMLParagraphElement>(null);
  const reason = training.closedReason;
  const was = useRef(reason);
  const { run } = training;

  useLayoutEffect(() => {
    const before = was.current;
    was.current = reason;
    // The removed field or "Stop" leaves focus on <body>; focus elsewhere stays where it is.
    if (before === reason || document.activeElement !== document.body) return;
    if (reason === null) focusShellTarget('composer');
    else if (reason === 'working') stopRef.current?.focus();
    else closedRef.current?.focus();
  }, [reason]);

  const ended =
    run !== null ? (
      <TestRunEnd run={run} />
    ) : training.agentId === null ? null : (
      <TrainingEnd
        agentId={training.agentId}
        trainingId={training.trainingId}
      />
    );

  if (reason === null)
    return (
      <>
        {ended}
        {composer}
      </>
    );

  const stop = (): void => {
    setFailure(null);
    // `command` has logged the refusal.
    void feed
      ?.stop()
      .catch(() =>
        setFailure(
          t(run === null ? 'training.stopFailed' : 'testRun.stopFailed'),
        ),
      );
  };
  const openTaken = (): void => {
    setFailure(null);
    take().catch((error: unknown) =>
      setFailure(describeLibraryError(tErrors, error, { where: 'take' }).text),
    );
  };

  return (
    <div className="flex flex-col gap-1 px-2">
      {ended}
      <div className="text-muted-foreground @container flex min-h-9 flex-wrap items-center justify-between gap-2 text-sm leading-5">
        {reason === 'working' ? (
          <>
            <p className="min-w-0">{t('testRun.working')}</p>
            {/* UXRD Accessibility: Tab goes model → "Stop". */}
            <div className="ml-auto flex items-center gap-1">
              {target !== undefined && <ModelPicker target={target} />}
              <Button ref={stopRef} variant="outline" size="sm" onClick={stop}>
                <SquareIcon aria-hidden />
                {t('training.stop')}
              </Button>
            </div>
          </>
        ) : (
          <p
            ref={closedRef}
            role="status"
            tabIndex={-1}
            className="min-w-0 outline-none"
          >
            {reason === 'taken' ? (
              <TakenLine run={run} forked={forked} onOpen={openTaken} />
            ) : (
              t('training.agentDeleted', { name: training.agentName ?? '' })
            )}
          </p>
        )}
      </div>
      {failure !== null && (
        <p role="alert" className="text-destructive text-xs leading-4">
          {failure}
        </p>
      )}
    </div>
  );
}

/** create-and-test MC-4: the agent chosen instead, and the way to its conversation. */
function TakenLine({
  run,
  forked,
  onOpen,
}: {
  run: TestRunSummary | null;
  forked: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations('chat.testRun');
  return (
    <>
      {t('taken', { name: run?.taken?.name ?? '' })}{' '}
      <button
        type="button"
        onClick={onOpen}
        className="text-foreground rounded-sm underline underline-offset-2"
      >
        {t('takenLink', { fork: forked ? 'yes' : 'no' })}
      </button>
    </>
  );
}

/** create-and-test MC-4: "The test is over: {status}" once, when the phase becomes the end during this visit. */
function TestRunEnd({ run }: { run: TestRunSummary }) {
  const tStatus = useTranslations('agents.trainingStatus');
  const { announcer } = useShellServices();
  const phase = useRef(run.phase);
  const endWords = tStatus(
    run.capped
      ? 'capped'
      : run.status === 'failed'
        ? 'failedNoReason'
        : 'stopped',
  );
  useEffect(() => {
    const before = phase.current;
    phase.current = run.phase;
    if (before !== 'ended' && run.phase === 'ended')
      announcer
        .getState()
        .announce('chat.testRun.endedAnnouncement', { status: endWords });
  }, [run.phase, endWords, announcer]);
  return null;
}

/**
 * trainer-continue MC-4: "Training finished: {status}" once, when the training stops running during this visit. The
 * status is the tab's: `TrainingView`, read on open and on each live change of the conversation (read-on-open).
 */
function TrainingEnd({
  agentId,
  trainingId,
}: {
  agentId: string;
  trainingId: string;
}) {
  const tStatus = useTranslations('agents.trainingStatus');
  const { announcer } = useShellServices();
  const view = useResource(
    () => libraryApi.training(agentId, trainingId),
    `training:${agentId}:${trainingId}`,
    'library',
  );
  // The training's conversation is its root's: its id is the training's.
  useReloadOnChange(view.data === undefined ? null : trainingId, view.reload);
  const status = view.data?.status;
  const statusWord =
    view.data === undefined
      ? null
      : tStatus(
          view.data.cappedAt !== null
            ? 'capped'
            : view.data.status === 'failed'
              ? 'failedNoReason'
              : view.data.status,
        );
  const before = useRef(status);
  useEffect(() => {
    const previous = before.current;
    before.current = status;
    if (previous === 'running' && status !== 'running' && statusWord !== null)
      announcer
        .getState()
        .announce('chat.training.endedAnnouncement', { status: statusWord });
  }, [status, statusWord, announcer]);
  return null;
}
