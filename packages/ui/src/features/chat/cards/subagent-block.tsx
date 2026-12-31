'use client';

import { type ReactNode } from 'react';
import { useLocale } from 'use-intl';

import { LanguageSchema, type AgentNode } from '@overture-os/contracts';

import { agentDescription } from '../../../builtin-name';
import { LaunchBlock, type LaunchCall } from '../../../subagent-block';
import { DocumentMarkdown } from '../content/document-markdown';
import { useFeed, useFeedSelector, useOpenAgent } from '../feed/feed-context';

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

  const locale = LanguageSchema.parse(useLocale());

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
