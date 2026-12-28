'use client';
import { type ReactNode } from 'react';
import type { AgentNode } from '@overture-os/contracts';
import {
  LaunchBlock,
  agentDescription,
  type LaunchCall,
} from '@overture-os/ui';
import { useLocale } from 'next-intl';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import {
  useFeed,
  useFeedSelector,
  useOpenAgent,
} from '@/features/chat/feed/feed-context';
export type { LaunchCall } from '@overture-os/ui';
const NO_CHILDREN: readonly AgentNode[] = [];
const renderMarkdown = (text: string) => <DocumentMarkdown text={text} />;
export function SubagentBlock({
  calls,
  children,
}: {
  calls: readonly LaunchCall[];
  children: ReactNode;
}) {
  const tree = useFeedSelector(
    (state) => state.view?.children ?? NO_CHILDREN,
    NO_CHILDREN,
  );
  const locale = useLocale();
  const feedAgent = useFeedSelector(
    (state) =>
      state.view?.kind === 'agent'
        ? agentDescription(state.view.agent, locale)
        : null,
    null,
  );
  const announcer = useFeed()?.announcer;
  return (
    <LaunchBlock
      calls={calls}
      tree={tree}
      feedAgent={feedAgent}
      openAgent={useOpenAgent()}
      renderMarkdown={renderMarkdown}
      onAnnounce={({ key, values }) =>
        announcer?.getState().announce(key, values)
      }
    >
      {children}
    </LaunchBlock>
  );
}
