'use client';

import { useEffect, useEffectEvent, useId } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { useAppPlatform } from '../../app-platform';
import { focusShellTarget, focusTargetOf, settingsHeading } from '../../focus';
import { useShellServices } from '../../lib/shell/shell-services';
import { PageContainer } from '../../page-container';

import { AssistantSection } from './assistant-section';
import { ConnectionsSection } from './connections-section';
import { LanguageSection } from './language-section';
import { ModelsSection } from './models-section';
import { MyMemoryTable } from './my-memory-table';
import { NotificationsSection } from './notifications-section';
import { PasswordSection } from './password-section';
import { ThemeSection } from './theme-section';

/** "My access": sections one under another in the feed column; the title is the shell header's `h1`. */
export function AccountScreen() {
  const { address, logger } = useAppPlatform();
  const { currentUser } = useShellServices();
  const user = useStore(currentUser, (state) => state.user);

  useEffect(() => {
    currentUser.load();
  }, [currentUser]);

  // Focus lands on the page's title, or in the section its address names, and scrolls the page to it. On the open page
  // the command that leads to a section moves the focus itself.
  const focusOnOpen = useEffectEvent(() =>
    focusShellTarget(focusTargetOf(address()), logger),
  );

  useEffect(() => focusOnOpen(), []);

  return (
    <PageContainer variant="narrow">
      <ConnectionsSection />
      <ModelsSection />
      <MemorySection />
      <PasswordSection hasPassword={user?.hasPassword === true} />
      <AssistantSection currentUser={currentUser} />
      <ThemeSection currentUser={currentUser} />
      <LanguageSection currentUser={currentUser} />
      <NotificationsSection currentUser={currentUser} />
    </PageContainer>
  );
}

/** The records agents keep about the signed-in user. */
function MemorySection() {
  const headingId = useId();
  const t = useTranslations('account.memory');

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2
        id={headingId}
        {...settingsHeading('memory')}
        className="text-heading font-semibold outline-none"
      >
        {t('title')}
      </h2>
      <MyMemoryTable threadId={null} />
    </section>
  );
}
