'use client';
import type { GrantedTool } from '@overture-os/contracts';
import { GrantedToolsView, grantKeyOf } from '../../../granted-tools';
import type { WidgetItems } from '../../../overview-widget';
import { useFeed } from '../../chat/feed/feed-context';
import { useShellServices } from '../../../lib/shell/shell-services';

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
      stillGranted={(tool) => {
        const { view } = feed.getState();
        return (
          view?.kind === 'thread' &&
          view.grantedTools.some((row) => grantKeyOf(row) === grantKeyOf(tool))
        );
      }}
      onRevoked={(tool) =>
        announcer.getState().announce('announce.toolRevoked', { tool })
      }
    />
  );
}
