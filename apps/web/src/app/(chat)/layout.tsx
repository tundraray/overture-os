import { Suspense, type ReactNode } from 'react';
import { cookies } from 'next/headers';
import { ChatShell } from '@/features/shell/chat-shell';
import {
  SIDEBAR_STATE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  parseSidebarOpen,
  parseSidebarWidth,
} from '@/features/shell/sidebar-settings';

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
    <ChatShell
      defaultSidebarOpen={parseSidebarOpen(
        store.get(SIDEBAR_STATE_COOKIE)?.value,
      )}
      defaultSidebarWidth={parseSidebarWidth(
        store.get(SIDEBAR_WIDTH_COOKIE)?.value,
      )}
    >
      {children}
    </ChatShell>
  );
}
