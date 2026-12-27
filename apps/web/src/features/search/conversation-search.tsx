'use client';

import type { ReactNode } from 'react';
import { ConversationSearch as Search, useSidebar } from '@overture-os/ui';
import { ShellLink } from '@/components/shell-link';
import { THREAD_LINK_ATTRIBUTE } from '@/components/thread-menu';
import { threadPath } from '@/lib/shell-route';
import { focusShellTarget, isFinePointer } from '@/lib/focus';
import { useShellServices } from '@/lib/shell/shell-services';

export function ConversationSearch({ children }: { children: ReactNode }) {
  const store = useShellServices().search;
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <Search
      store={store}
      link={(match, open) => (
        <ShellLink
          {...{ [THREAD_LINK_ATTRIBUTE]: '' }}
          href={threadPath(match.threadId)}
          onClick={(event) => {
            open();
            // A match in a message or a tool result: the feed focuses its target (search-result.md, opening).
            // A title match opens its conversation as usual, like a conversation link (UXRD 7.4).
            if (isMobile) {
              setOpenMobile(false);
              if (match.place === 'title') focusShellTarget('page-title');
              return;
            }
            if (match.place !== 'title' || event.detail === 0) return;
            focusShellTarget(isFinePointer() ? 'composer' : 'page-title');
          }}
        />
      )}
    >
      {children}
    </Search>
  );
}
