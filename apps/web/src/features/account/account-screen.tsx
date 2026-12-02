'use client';

import { useEffect, useId } from 'react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type { CurrentUserStore } from '@/features/auth/current-user';
import { accessApi } from '@/features/admin/access-api';
import { MemoryTable } from '@/features/library/memory/memory-table';
import { useResource } from '@/hooks/use-resource';
import { focusShellTarget, type FocusTarget } from '@/lib/focus';
import { THEME_SECTION_ID } from '@/lib/shell-route';
import { ConnectionsSection } from './connections-section';
import { LanguageSection } from './language-section';
import { ModelsSection } from './models-section';
import {
  NOTIFICATIONS_SECTION_ID,
  NotificationsSection,
} from './notifications-section';
import { PasswordSection } from './password-section';
import { ThemeSection } from './theme-section';
import { PageContainer } from '@/components/page-container';

/** The anchors of "My access" that lead focus past the page title. */
const HASH_TARGET: Partial<Record<string, FocusTarget>> = {
  [`#${THEME_SECTION_ID}`]: 'theme-picker',
  [`#${NOTIFICATIONS_SECTION_ID}`]: 'notifications-heading',
};

/**
 * Screen 3 "My access" (UXRD): sections one under another in the feed column (chat-shell UXRD, D-01);
 * the title is the shell header's `h1`. The parts `mcp-connect` and `access` add MA-01 and MA-02 above
 * MA-03; the theming section TP-01, the i18n section LN-01 and the live-feed section LF-04 come last. The store comes from the shell: one read of the employee per
 * page load.
 */
export function AccountScreen({
  currentUser,
}: {
  currentUser: CurrentUserStore;
}) {
  const user = useStore(currentUser, (state) => state.user);

  useEffect(() => {
    currentUser.load();
  }, [currentUser]);

  // UXRD, focus order: after the move to the page, focus lands on its title; the menu's "Theme: …" leads
  // to the checked theme card instead (theming UXRD, TP-02), a click on the test notification to the heading of
  // "Notifications" (attention-push DC-8), and the focus scrolls the page to it.
  useEffect(() => {
    focusShellTarget(HASH_TARGET[window.location.hash] ?? 'page-title');
  }, []);

  return (
    <PageContainer variant="narrow">
      <ConnectionsSection />
      <ModelsSection />
      <MemorySection />
      <PasswordSection hasPassword={user?.hasPassword === true} />
      <ThemeSection currentUser={currentUser} />
      <LanguageSection currentUser={currentUser} />
      <NotificationsSection currentUser={currentUser} />
    </PageContainer>
  );
}

/** UXRD ME-02: the records agents keep about the signed-in employee, the table of ME-01. */
function MemorySection() {
  const headingId = useId();
  const t = useTranslations('account.memory');
  const memory = useResource(accessApi.memory, 'my-memory', 'account');

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="text-base leading-6 font-semibold">
        {t('title')}
      </h2>
      <MemoryTable
        caption={t('title')}
        memory={memory}
        empty={{ title: t('empty') }}
        remove={accessApi.deleteMemory}
        history={accessApi.memoryHistory}
        revert={accessApi.revertMemory}
        author="you"
      />
    </section>
  );
}
