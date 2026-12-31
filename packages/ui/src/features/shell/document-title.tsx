'use client';

import { useAuiState } from '@assistant-ui/react';
import { useTranslations } from 'use-intl';

import { isPageRoute, parseShellRoute } from '@overture-os/client';

import { useAppPath } from '../../app-platform';
import { selectMainItem } from '../../lib/shell/main-thread';
import { useMainViewState } from '../../lib/shell/main-view-state';
import { useConversationName } from '../../lib/shell/use-assistant';
import { APP_NAME, pageTitle } from '../../page-title';
import { useDocumentTitle } from '../../use-document-title';

/**
 * The browser tab title, which the Next route announcer reads. `/` → "New chat — Overture OS"; a missing chat → "Chat
 * not found — Overture OS"; a deleted one → "Overture OS"; the open thread → "{Title} — Overture OS" or "New chat —
 * Overture OS"; the assistant's conversation → "{Its name} — Overture OS". `/account` → "My access — Overture OS".
 * `/notifications` → "Notifications — Overture OS". A panel, library or tasks address is titled by its own screen
 * (`PageHeader`, `AdminGate`), which knows the record's name. While the URL thread is still resolving the previous
 * title stays. Renders nothing.
 */
export function DocumentTitle() {
  const t = useTranslations('shell');
  const tCentre = useTranslations('notificationCentre');
  const conversationName = useConversationName();
  const route = parseShellRoute(useAppPath());
  const { view, routeThreadId, mainRemoteId } = useMainViewState();
  const mainTitle = useAuiState((s) => selectMainItem(s)?.title);

  const title = ((): string | undefined => {
    if (route.kind === 'account') return pageTitle(t('page.account'));
    if (route.kind === 'archive') return pageTitle(t('page.archive'));
    if (route.kind === 'notifications') return pageTitle(tCentre('title'));
    if (isPageRoute(route)) return undefined;
    if (routeThreadId === undefined) return pageTitle(t('sidebar.newChat'));
    if (view.kind === 'not-found') return pageTitle(t('notice.notFound.title'));
    if (view.kind === 'load-error') return APP_NAME;
    if (view.kind === 'switching' || mainRemoteId !== routeThreadId) {
      return undefined;
    }

    return pageTitle(conversationName({ id: routeThreadId, title: mainTitle }));
  })();

  useDocumentTitle(title);

  return null;
}
