import type { ReactNode } from 'react';

import { HistorySelectionProvider } from '@ui/features/shell/history/history-selection';
import { SendToSelectedDialog } from '@ui/features/shell/history/send-to-selected-dialog';
import { InShell } from '../environments';

/** The column of the sidebar card with what the history needs around it. */
export const SidebarColumn = ({
  path,
  children,
}: {
  path?: string;
  children: ReactNode;
}) => (
  <InShell path={path}>
    <HistorySelectionProvider
      renderMessage={(props) => <SendToSelectedDialog {...props} />}
      focusFallback={() => null}
    >
      <div
        data-sidebar="content"
        className="h-[36rem] w-72 overflow-y-auto bg-sidebar py-2"
      >
        {children}
      </div>
    </HistorySelectionProvider>
  </InShell>
);
