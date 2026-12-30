'use client';

import { ArrowUpRightIcon, BotIcon } from 'lucide-react';
import { useEffect, useId } from 'react';
import { useTranslations } from 'use-intl';

import {
  threadPath,
  type ChipRecord,
  type TrackerTaskConversation,
} from '@overture-os/contracts';

import { RECORD_KIND_ICON } from '../../composer-records';
import { ConversationStateLabel } from '../../conversation-state';
import { useShellServices } from '../../lib/shell/shell-services';
import { useConversationName } from '../../lib/shell/use-assistant';
import { LinkRow } from '../../link-row';
import { useChatAgents } from '../chat/thread/composer-actions';

/** The task's conversations, the latest first, deleted ones as rows without a link. */
export function TaskConversations({
  conversations,
}: {
  conversations: readonly TrackerTaskConversation[];
}) {
  const t = useTranslations('tracker.conversations');
  const headingId = useId();
  const { libraryIndex } = useShellServices();
  const agents = useChatAgents().map((agent) => agent.chip);
  // The agents' icons read the library list, as a conversation does on entering.
  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2
        id={headingId}
        className="flex min-h-8 items-center text-ui font-medium tabular-nums"
      >
        {t('title', { count: conversations.length })}
      </h2>
      <ul className="flex flex-col">
        {conversations.map((conversation) => (
          <ConversationRow
            key={conversation.id}
            conversation={conversation}
            agents={agents}
          />
        ))}
      </ul>
    </section>
  );
}

function ConversationRow({
  conversation,
  agents,
}: {
  conversation: TrackerTaskConversation;
  agents: readonly ChipRecord[];
}) {
  const t = useTranslations('tracker.conversations');
  const tThread = useTranslations('shell.thread');
  const conversationName = useConversationName();
  const tAgent = useTranslations('common.agentField');
  const title = conversationName(conversation);
  const agentName = conversation.agent?.name ?? tAgent('chatAgent');
  const kind = agents.find(
    (agent) => agent.id === conversation.agent?.id,
  )?.kind;
  const AgentIcon = kind === undefined ? BotIcon : RECORD_KIND_ICON[kind];
  const agentLine = (
    <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
      <AgentIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{agentName}</span>
    </span>
  );

  if (conversation.deleted)
    return (
      <li className="flex flex-col gap-0.5 border-b border-border px-1 py-2 last:border-b-0">
        <span className="line-clamp-2 text-ui text-muted-foreground">
          {title} · {t('deleted')}
        </span>
        {agentLine}
      </li>
    );

  return (
    <LinkRow href={threadPath(conversation.id)}>
      <span className="sr-only">
        {title}
        {conversation.state !== null &&
          tThread(`stateMark.${conversation.state}`)}
        , {agentName}
      </span>
      {conversation.state !== null && (
        <ConversationStateLabel
          state={conversation.state}
          label={tThread(`state.${conversation.state}`)}
        />
      )}
      <span
        aria-hidden
        className="flex items-start gap-1 text-ui text-foreground"
      >
        <span className="line-clamp-2">{title}</span>
        <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      </span>
      <span aria-hidden>{agentLine}</span>
    </LinkRow>
  );
}
