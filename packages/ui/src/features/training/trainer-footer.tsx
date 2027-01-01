'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';

import { trainingStatusKey } from '../../elements';
import { useShellServices, type TrainerFooterProps } from '../../lib/shell';

/**
 * The footer of a training's own conversation: the composer, or the closing line once its agent is deleted. Focus that
 * was in the removed field goes to the line.
 */
export function TrainerFooter({ training, composer }: TrainerFooterProps) {
  const t = useTranslations('chat.training');
  const closedRef = useRef<HTMLParagraphElement>(null);
  const closed = training.closedReason !== null;
  useEndAnnouncement(training.status);

  useLayoutEffect(() => {
    // The removed field leaves focus on <body>; focus elsewhere stays where it is.
    if (closed && document.activeElement === document.body) {
      closedRef.current?.focus();
    }
  }, [closed]);

  if (!closed) return composer;

  return (
    <p
      ref={closedRef}
      role="status"
      tabIndex={-1}
      className="text-muted-foreground flex min-h-9 items-center px-2 text-ui outline-none"
    >
      {t('agentDeleted', { name: training.agentName ?? '' })}
    </p>
  );
}

/** "Training finished: {status}" once, when the training stops running during this visit. */
function useEndAnnouncement(status: TrainerFooterProps['training']['status']) {
  const tStatus = useTranslations('agents.trainingStatus');
  const { announcer } = useShellServices();
  const word = tStatus(trainingStatusKey(status));
  const before = useRef(status);

  useEffect(() => {
    const previous = before.current;
    before.current = status;
    if (previous !== 'running' || status === 'running') return;

    announcer
      .getState()
      .announce('chat.training.endedAnnouncement', { status: word });
  }, [status, word, announcer]);
}
