'use client';
import {
  SendLaterDialog as Dialog,
  type SendLaterDialogProps,
} from '@overture-os/ui';
import { useAui } from '@assistant-ui/react';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeed } from '@/features/chat/feed/feed-context';
import { seatTools, takeSeat } from '@/features/chat/feed/use-feed-runtime';
import type { SeedTarget } from '@/lib/shell/composer-seed';

export function SendLaterDialog({
  target,
  ...props
}: Pick<SendLaterDialogProps, 'open' | 'onOpenChange' | 'finalFocus'> & {
  target: SeedTarget;
}) {
  const { composerSeed, announcer } = useShellServices();
  const aui = useAui();
  const feed = useFeed();
  const seat = { composerSeed, target };
  if (!feed) return null;
  return (
    <Dialog
      {...props}
      tools={seatTools(seat)}
      schedule={async (sendAt) => {
        const { files, pills } = composerSeed.getState();
        await feed.delay({
          sendAt,
          text: aui.composer.getState().text.trim(),
          tools: seatTools(seat),
          files: (files.get(target) ?? []).flatMap((tile) =>
            tile.status === 'uploaded' ? [tile.summary] : [],
          ),
          pills: pills.get(target) ?? [],
        });
        takeSeat(seat);
        composerSeed.takeFiles(target);
        aui.composer.setText('');
      }}
      onScheduled={(when) =>
        announcer.getState().announce('announce.delayedScheduled', { when })
      }
    />
  );
}
