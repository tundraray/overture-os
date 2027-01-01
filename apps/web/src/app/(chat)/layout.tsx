import { cookies } from 'next/headers';
import { Suspense, type ReactNode } from 'react';

import { parseSidebarOpen, parseSidebarWidth } from '@overture-os/ui';

import { WebChatShell } from '@/features/shell/web-chat-shell';
import {
  parseSidebarProject,
  SIDEBAR_PROJECT_COOKIE,
  SIDEBAR_STATE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
} from '@/lib/shell/sidebar-settings';

type ChatLayoutProps = { children: ReactNode };

export default function ChatLayout({ children }: ChatLayoutProps) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <ChatShellWithSidebarCookies>{children}</ChatShellWithSidebarCookies>
    </Suspense>
  );
}

/** Background shown until the dynamic part of the shell streams in; makes no layout assumptions. */
function ShellFallback() {
  return <div aria-hidden className="bg-background min-h-dvh w-full flex-1" />;
}

/** Reading cookies() makes the group dynamic; the root layout stays static. The first frame has the saved sidebar. */
async function ChatShellWithSidebarCookies({ children }: ChatLayoutProps) {
  const store = await cookies();
  return (
    <WebChatShell
      defaultSidebarOpen={parseSidebarOpen(
        store.get(SIDEBAR_STATE_COOKIE)?.value,
      )}
      defaultSidebarWidth={parseSidebarWidth(
        store.get(SIDEBAR_WIDTH_COOKIE)?.value,
      )}
      defaultSidebarProject={parseSidebarProject(
        store.get(SIDEBAR_PROJECT_COOKIE)?.value,
      )}
    >
      {children}
    </WebChatShell>
  );
}
