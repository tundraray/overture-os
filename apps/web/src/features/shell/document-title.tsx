'use client';

import { usePathname } from 'next/navigation';
import { useAuiState } from '@assistant-ui/react';
import { useLocale, useTranslations } from 'next-intl';
import {
  APP_NAME,
  pageTitle,
  useDocumentTitle,
} from '@/hooks/use-document-title';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { selectAgent } from '@/features/chat/feed/to-feed';
import { agentDescription } from '@/i18n/builtin-name';
import { isPageRoute, parseShellRoute } from '@/lib/shell-route';
import { selectMainItem } from '@/lib/shell/main-thread';
import { useMainViewState } from '@/lib/shell/main-view-state';

/**
 * UX-04: the browser tab title, which the Next route announcer reads. `/` → "New chat — Overture OS";
 * TH-06 → "Chat not found — Overture OS"; TH-07 → "Overture OS"; the open thread → "{Title} — Overture OS"
 * or "New chat — Overture OS". `/agents` → "Agents — Overture OS" (MC-4); an agent page → "{name} —
 * Overture OS" (MC-8), "Agent not found — Overture OS" (MC-15), "Overture OS" on a failed read. `/account` →
 * "My access — Overture OS" (enterprise-access MC-7). `/notifications` → "Notifications — Overture OS" (attention-push
 * MC-12). A panel, library or schedules address is titled by its own screen
 * (`PageHeader`, `AdminGate`), which knows the record's name (custom-agents MC-1, MC-7, MC-18). While the URL thread or agent is still
 * resolving the previous title stays. Renders nothing; on an agent page it reads the agent's store from
 * `AgentFeedProvider`.
 */
export function DocumentTitle() {
  const t = useTranslations('shell');
  const tCentre = useTranslations('notificationCentre');
  const route = parseShellRoute(usePathname());
  const { view, routeThreadId, mainRemoteId } = useMainViewState();
  const mainTitle = useAuiState((s) => selectMainItem(s)?.title);
  const locale = useLocale();
  const agent = useFeedSelector((state) => selectAgent(state.view), null);
  const agentLoadError = useFeedSelector((state) => state.loadError, null);

  const title = ((): string | undefined => {
    if (route.kind === 'agents') return pageTitle(t('page.agents'));
    if (route.kind === 'account') return pageTitle(t('page.account'));
    if (route.kind === 'archive') return pageTitle(t('page.archive'));
    if (route.kind === 'notifications') return pageTitle(tCentre('title'));
    if (isPageRoute(route)) return undefined;
    if (route.kind === 'agent') {
      if (agentLoadError === 'not_found')
        return pageTitle(t('notice.agentNotFound.title'));
      if (agentLoadError !== null) return APP_NAME;
      return agent === null
        ? undefined
        : pageTitle(agentDescription(agent, locale));
    }
    if (routeThreadId === undefined) return pageTitle(t('sidebar.newChat'));
    if (view.kind === 'not-found') return pageTitle(t('notice.notFound.title'));
    if (view.kind === 'load-error') return APP_NAME;
    if (view.kind === 'switching' || mainRemoteId !== routeThreadId)
      return undefined;
    const text = mainTitle?.trim() ?? '';
    return pageTitle(text === '' ? t('thread.untitled') : text);
  })();

  useDocumentTitle(title);

  return null;
}
