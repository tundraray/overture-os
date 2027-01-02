'use client';

import { useAuiState } from '@assistant-ui/react';
import { useLayoutEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';

import { ComposerInterruptButton, FILE_LINE_CLASS } from '../../../elements';
import { useShellServices } from '../../../lib/shell';
import { useFeed, useFeedSelector } from '../feed/feed-context';

/** Under the field: the last interrupt did not reach the computer, so the turn may go on there. */
export function CliInterruptRefused() {
  const t = useTranslations('chat.cli');
  const refused = useFeedSelector((state) => state.interruptRefused, false);
  return refused ? (
    <p role="alert" className={FILE_LINE_CLASS}>
      {t('interruptRefused')}
    </p>
  ) : null;
}

/**
 * "Interrupt" of a CLI's turn: the program on the computer takes a while to end, so the button stays with the focus and
 * says so. `onEnd` takes the focus of a button that is gone.
 */
export function CliInterrupt({ onEnd }: { onEnd: () => void }) {
  const t = useTranslations('agents');
  const tCli = useTranslations('chat.cli');
  const { announcer } = useShellServices();
  const feed = useFeed();
  const running = useAuiState((s) => s.thread.isRunning);
  const stopping = useFeedSelector((state) => state.stopping, false);
  const wasRunning = useRef(running);

  useLayoutEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (ended && document.activeElement === document.body) onEnd();
  }, [onEnd, running]);

  if (!running || feed === null) return null;

  return (
    <ComposerInterruptButton
      type="button"
      label={stopping ? tCli('stopping') : t('interrupt')}
      disabled={stopping}
      focusableWhenDisabled
      onClick={() => {
        announcer.getState().announce('announce.cliStopping');
        // The store has logged the refusal; the button offers the interrupt again.
        void feed.interrupt().catch(() => undefined);
      }}
    />
  );
}
