'use client';

import { useEffect } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { parseShellRoute } from '@overture-os/client';
import { ACTIVITY_PARAM, AGENT_PARAM } from '@overture-os/contracts';

import { useAppPath, useAppPlatform } from '../../app-platform';
import { useShellServices } from '../../lib/shell/shell-services';
import { useIsAssistant } from '../../lib/shell/use-assistant';

/**
 * A conversation's address that names a sub-agent or an activity opens its tab and drops the parameter, without waiting
 * for the conversation, so a reload does not bring a closed tab back. It waits only for the employee, whose saved tabs
 * the new one joins. An activity opens in the assistant's conversation alone.
 */
export function PanelLinkTarget() {
  const t = useTranslations('shell.panel');
  const route = parseShellRoute(useAppPath());
  const threadId = route.kind === 'chat' ? route.threadId : undefined;
  const { address, replaceAddress, useSearch } = useAppPlatform();
  // The query, not only the path: a link may lead to the conversation already on screen.
  const search = useSearch();
  const agentId = search.get(AGENT_PARAM);
  const activityId = search.get(ACTIVITY_PARAM);
  const assistant = useIsAssistant(threadId);
  const { currentUser, panel } = useShellServices();
  const userKnown = useStore(currentUser, (state) => state.user !== null);

  useEffect(() => {
    if (threadId === undefined || !userKnown) return;
    if (agentId === null && activityId === null) return;

    const url = new URL(address(), window.location.origin);
    url.searchParams.delete(AGENT_PARAM);
    url.searchParams.delete(ACTIVITY_PARAM);
    replaceAddress(`${url.pathname}${url.search}${url.hash}`);

    if (agentId) {
      panel.open(threadId, { kind: 'agent', agentId, name: t('agentTab') });
    }
    if (activityId && assistant) {
      panel.open(threadId, { kind: 'activity', activityId });
    }
  }, [
    threadId,
    agentId,
    activityId,
    assistant,
    userKnown,
    panel,
    address,
    replaceAddress,
    t,
  ]);

  return null;
}
