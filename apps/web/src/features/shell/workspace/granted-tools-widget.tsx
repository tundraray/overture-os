'use client';
import type { GrantedTool } from '@overture-os/contracts';
import { GrantedToolsView, type WidgetItems } from '@overture-os/ui';
import { useFeed } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/lib/shell/shell-services';

export function GrantedToolsWidget({
  widget,
}: {
  widget: WidgetItems<GrantedTool>;
}) {
  const feed = useFeed();
  const { announcer } = useShellServices();
  if (feed === null) return null;
  return (
    <GrantedToolsView
      widget={widget}
      revokeTool={feed.revokeTool}
      stillGranted={({ server, tool }) => {
        const { view } = feed.getState();
        return (
          view?.kind === 'thread' &&
          view.grantedTools.some(
            (row) => row.server === server && row.tool === tool,
          )
        );
      }}
      onRevoked={(tool) =>
        announcer.getState().announce('announce.toolRevoked', { tool })
      }
    />
  );
}
