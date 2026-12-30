'use client';

import { SquareIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import { trainingStatusKey } from '../../agent-status';
import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import { focusShellTarget } from '../../focus';
import { useShellServices } from '../../lib/shell/shell-services';
import type { TrainerFooterProps } from '../../lib/shell/shell-slots';
import { useFeed } from '../chat/feed/feed-context';
import { ModelPicker } from '../chat/thread/model-picker';

import { useTrainingView } from './use-training-view';

/**
 * The footer of a training's own conversation (trainer-continue KD-1, TN-01), by `training.closedReason` alone: the
 * composer while it is empty; "The trainer is working" with the model and "Stop"; the deleted agent. Focus that was in
 * the field or on "Stop" follows the footer: the field to "Stop", "Stop" to the field, either to the closing line's text
 * (UXRD, Accessibility).
 */
export function TrainerFooter({
  training,
  target,
  composer,
}: TrainerFooterProps) {
  const logger = useLogger();
  const t = useTranslations('chat');
  const feed = useFeed();
  const [failure, setFailure] = useState<string | null>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const closedRef = useRef<HTMLParagraphElement>(null);
  const reason = training.closedReason;
  const was = useRef(reason);

  useLayoutEffect(() => {
    const before = was.current;
    was.current = reason;
    // The removed field or "Stop" leaves focus on <body>; focus elsewhere stays where it is.
    if (before === reason || document.activeElement !== document.body) return;
    if (reason === null) focusShellTarget('composer', logger);
    else if (reason === 'working') stopRef.current?.focus();
    else closedRef.current?.focus();
  }, [reason, logger]);

  const ended =
    training.agentId === null ? null : (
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
    void feed?.stop().catch(() => setFailure(t('training.stopFailed')));
  };

  return (
    <div className="flex flex-col gap-1 px-2">
      {ended}
      <div className="text-muted-foreground @container flex min-h-9 flex-wrap items-center justify-between gap-2 text-ui">
        {reason === 'working' ? (
          <>
            <p className="min-w-0">{t('training.working')}</p>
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
            {t('training.agentDeleted', { name: training.agentName ?? '' })}
          </p>
        )}
      </div>
      {failure !== null && (
        <p role="alert" className="text-destructive text-caption">
          {failure}
        </p>
      )}
    </div>
  );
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
  const view = useTrainingView(agentId, trainingId);
  const status = view?.status;
  const statusWord =
    view === undefined
      ? null
      : tStatus(trainingStatusKey(view.status, view.cappedAt !== null));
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
