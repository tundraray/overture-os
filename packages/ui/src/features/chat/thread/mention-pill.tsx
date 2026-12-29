'use client';

import type { FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import {
  mentionedRootOf,
  ShownMentionRefSchema,
  type MentionRef,
} from '@overture-os/contracts';
import { z } from 'zod';
import type { MessageMention } from '@overture-os/client';
import {
  isConversationShown,
  threadPath,
  trackerTaskPath,
} from '@overture-os/client';
import { MessagePillsView } from '../../../mention-pill';
import { ShellLink } from '../../../shell-link';
import { useBesideTab } from '../../../lib/shell/beside-tab';
import { useShellServices, useAccess } from '../../../lib/shell/shell-services';

const MessageMentionsSchema = z.array(
  z.object({
    ref: ShownMentionRefSchema,
    title: z.string().nullable(),
    unavailable: z.boolean(),
  }) satisfies z.ZodType<MessageMention>,
);
const NO_MENTIONS: readonly MessageMention[] = [];

/** The raw `FeedMessageMeta.mentions` of the message: the selector returns the stored value, so it stays stable. */
const messageMentionsOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['mentions'];

/** The pills of a user's message or a task (`FeedMessageMeta.mentions`); none for any other message. */
export function useMessageMentions(): readonly MessageMention[] {
  const mentions = MessageMentionsSchema.safeParse(
    useAuiState(messageMentionsOf),
  );
  return mentions.success ? mentions.data : NO_MENTIONS;
}

/** Where a pill leads (UXRD MN-03): a conversation, a document's conversation, a task's page in the tracker. */
const hrefOf = (ref: MentionRef): string =>
  ref.kind === 'task'
    ? trackerTaskPath(ref.id)
    : threadPath(ref.kind === 'document' ? ref.threadId : ref.id);

export const MessagePills: FC<{ mentions: readonly MessageMention[] }> = ({
  mentions,
}) => {
  const { panel } = useShellServices();
  const beside = useBesideTab();
  const access = useAccess();
  // A conversation found closed since the message was read is not named any more.
  const shown = mentions.map((mention) => {
    const threadId = mentionedRootOf(mention.ref);
    return threadId === null || isConversationShown(access, threadId)
      ? mention
      : { ...mention, title: null, unavailable: true };
  });
  return (
    <MessagePillsView
      mentions={shown}
      link={(ref, name, props) => (
        <ShellLink
          {...props}
          href={hrefOf(ref)}
          onClick={(event) => {
            if (ref.kind !== 'document') return;
            // Inside the beside conversation's tab the document opens beside it, in the panel it stands in, and the
            // tab stays on its conversation.
            if (beside !== null) event.preventDefault();
            panel.open(
              beside === null ? ref.threadId : panel.getState().threadId,
              {
                kind: 'document',
                documentId: Number(ref.id),
                name,
              },
              event.currentTarget,
            );
          }}
        />
      )}
    />
  );
};
