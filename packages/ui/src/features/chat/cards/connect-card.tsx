'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { feedThreadIdOf } from '@overture-os/client';
import { McpConnectCardSchema } from '@overture-os/contracts';

import { useAppPlatform, useLogger } from '../../../app-platform';
import type { WaitingCardProps } from '../../../card-parts';
import { ConnectCardView } from '../../../connect-card';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useFeedSelector } from '../feed/feed-context';

import { OriginLabel } from './origin-label';

export function ConnectCard(props: WaitingCardProps) {
  const logger = useLogger();
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  const { confirmation } = props;
  const content = McpConnectCardSchema.safeParse(confirmation.content);
  if (!content.success) {
    logger.error('[web-feed] connect card outside the contract', {
      decisionId: confirmation.decisionId,
    });

    return null;
  }
  if (threadId === null) {
    throw new Error('A connect card must stand in a conversation.');
  }

  return (
    <ConnectCardOf
      {...props}
      threadId={threadId}
      server={content.data.server}
    />
  );
}

function ConnectCardOf({
  threadId,
  server,
  ...props
}: WaitingCardProps & { threadId: string; server: string }) {
  const { confirmation, byChat } = props;
  const logger = useLogger();
  const t = useTranslations('agents.connect');
  const { mcpConnections } = useShellServices();
  const { useMcpSignIn } = useAppPlatform();

  const signIn = useMcpSignIn({
    from: 'card',
    threadId,
    server,
    decisionId: confirmation.decisionId,
  });

  return (
    <ConnectCardView
      {...props}
      onDecide={(decision) => {
        logger.info('[web-feed] connect card decision', {
          decisionId: confirmation.decisionId,
          server,
          action: decision.approve ? 'connect' : 'notNow',
        });

        return props.onDecide(decision);
      }}
      origin={<OriginLabel confirmation={confirmation} byChat={byChat} />}
      onConnected={() => {
        toast.success(t('connected', { server }));
        mcpConnections.changed();
      }}
      oauth={signIn}
    />
  );
}
