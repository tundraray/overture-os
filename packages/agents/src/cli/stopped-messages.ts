import {
  type MentionRef,
  mentionRefOf,
  type MessageContext,
  type Screen,
  SendRefusalSchema,
} from '@overture-os/contracts';
import type {
  DelayedMessagesRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import type { StepMessage } from '@overture-os/runtime';

import type { BaseAgent } from '../agent/base-agent';
import { entriesOf, userMessageOf } from '../agent/step/deliver';
import { signalConversation } from '../session/conversation-signal';

export interface StoppedMessagesDeps extends Pick<
  BaseAgent,
  'sessions' | 'messageRows' | 'tasks' | 'scriptChanges'
> {
  readonly history: Pick<BaseAgent['history'], 'append'>;
  readonly delayedRows: Pick<DelayedMessagesRepository, 'insert'>;
  readonly signals: Pick<RuntimeTasksRepository, 'notify'>;
}

/** What the user had open, without its snapshot: the send takes a new one. */
function screenOf(context: MessageContext | null): Screen | null {
  const screen = context?.screen ?? null;
  switch (screen?.kind) {
    case undefined:
      return null;
    case 'thread':
      return { kind: 'thread' };
    case 'document':
      return {
        kind: 'document',
        documentId: screen.documentId,
        version: screen.version,
      };
    case 'file':
      return { kind: 'file', fileId: screen.file.id };
  }
}

/**
 * Keeps the messages a stop found in the queue, in the caller's transaction, which marks them delivered. The user's wait
 * among the conversation's delayed ones until he sends or deletes them, so none leaves with a later message; those of
 * another agent go into the history.
 */
export async function keepStopped(
  deps: StoppedMessagesDeps,
  agent: {
    readonly taskId: string;
    readonly rootId: string;
    readonly ownerId: string;
    readonly type: string;
    readonly input: unknown;
  },
  messages: readonly StepMessage[],
): Promise<void> {
  const { taskId, rootId, ownerId } = agent;
  const own = messages.flatMap((message) => {
    const content = userMessageOf(message);
    return content === undefined
      ? []
      : [{ content, sentAt: message.createdAt }];
  });
  await deps.history.append(
    taskId,
    await entriesOf(deps, {
      ...agent,
      messages: messages.filter(
        (message) => userMessageOf(message) === undefined,
      ),
    }),
  );
  for (const { content, sentAt } of own)
    await deps.delayedRows.insert({
      conversationId: taskId,
      ownerId,
      // Keeps the order of the messages; the refusal holds the row, whatever its term.
      sendAt: sentAt,
      message: {
        text: content.text,
        files: content.files,
        tools: content.tools,
        mentions: content.mentions
          .map(mentionRefOf)
          .filter((ref): ref is MentionRef => ref.id !== null),
        screen: screenOf(content.context),
        installationId: content.installationId,
      },
      refusal: SendRefusalSchema.enum.interrupted,
    });
  if (own.length > 0)
    await signalConversation(deps.signals, {
      ownerId,
      event: { type: 'change', data: { threadId: rootId, kind: 'state' } },
    });
}
