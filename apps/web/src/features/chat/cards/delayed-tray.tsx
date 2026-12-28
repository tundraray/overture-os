'use client';
import { DelayedTray as Tray, delayedReasonText } from '@overture-os/ui';
import type { DelayedMessage } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { focusShellTarget } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import { useAnnounceRefusals } from '@/lib/shell/use-announce-refusals';
import { useFeed } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/lib/shell/shell-services';

export function DelayedTray({
  delayed,
  folded,
}: {
  delayed: readonly DelayedMessage[];
  folded: boolean;
}) {
  const feed = useFeed();
  const { announcer } = useShellServices();
  const field = useComposerFocusTarget();
  const t = useTranslations('chat');
  useAnnounceRefusals(delayed, (row, refusal) => ({
    key: 'announce.delayedRefused',
    values: { reason: delayedReasonText(t, refusal, row.tools) },
  }));
  return (
    feed && (
      <Tray
        delayed={delayed}
        folded={folded}
        sendNow={feed.sendDelayedNow}
        remove={feed.deleteDelayed}
        onDeleted={() =>
          announcer.getState().announce('announce.delayedDeleted')
        }
        focusField={() => focusShellTarget(field)}
      />
    )
  );
}
