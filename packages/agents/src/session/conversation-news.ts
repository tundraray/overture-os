import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  AgentMessageKindSchema,
  CHILD_FINISHED_KIND,
  type ConversationNews as News,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  IdentityUsersRepository,
} from '@overture-os/db';
import {
  Inbox,
  isFinished,
  TaskControl,
  type StepMessage,
  type Task,
} from '@overture-os/runtime';

import { AGENTS_LOGGER } from '../agents.tokens';

import { resumeOf } from './resume';
import { isQuestion } from './task-tree';

const { user_message: userMessage, conversation_news: conversationNews } =
  AgentMessageKindSchema.enum;

/** The conversation something happened in. */
interface Conversation {
  readonly rootId: string;
  readonly ownerId: string;
}

/**
 * Whether an answer of the root ends the work of its conversation: no subagent or script under it works, and nothing
 * waits in its queue that it is going to answer.
 */
function isWorkFinished({
  rootId,
  tree,
  waiting,
}: {
  readonly rootId: string;
  readonly tree: readonly Pick<Task, 'taskId' | 'type' | 'status'>[];
  readonly waiting: readonly Pick<StepMessage, 'kind'>[];
}): boolean {
  return (
    tree.every(
      (task) =>
        task.taskId === rootId || isQuestion(task) || isFinished(task.status),
    ) &&
    !waiting.some(
      ({ kind }) => kind === userMessage || kind === CHILD_FINISHED_KIND,
    )
  );
}

/**
 * What a conversation the assistant follows tells it, as a message in the queue of its owner's assistant. Every method
 * writes in the caller's transaction and does nothing for a conversation that is not followed.
 */
@Injectable()
export class ConversationNews {
  private readonly logger: Logger;

  constructor(
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<
      ConversationsRepository,
      'followedByAssistant' | 'setFollowedByAssistant' | 'root'
    >,
    @Inject(IdentityUsersRepository)
    private readonly users: Pick<IdentityUsersRepository, 'findById'>,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'get' | 'listTree'>,
    @Inject(Inbox)
    private readonly inbox: Pick<Inbox, 'enqueue' | 'listPending'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.conversation-news' });
  }

  /** The root answered: when that ends the work, the assistant learns it and follows no more. */
  async answered(conversation: Conversation): Promise<void> {
    const { rootId, ownerId } = conversation;
    if (!(await this.conversationRows.followedByAssistant(rootId))) return;
    const tree = await this.tasks.listTree(rootId, ownerId);
    const waiting = await this.inbox.listPending(rootId, ownerId);
    if (isWorkFinished({ rootId, tree, waiting }))
      await this.tellEnd(conversation, 'finished');
  }

  /** The root failed: the assistant learns it and follows no more. */
  failed(conversation: Conversation): Promise<void> {
    return this.tellEnd(conversation, 'failed');
  }

  /** An agent of the conversation opened a card; the assistant goes on following. */
  async needsDecision(conversation: Conversation): Promise<void> {
    if (await this.conversationRows.followedByAssistant(conversation.rootId))
      await this.tell(conversation, 'needs_decision');
  }

  private async tellEnd(
    conversation: Conversation,
    event: News['event'],
  ): Promise<void> {
    if (
      await this.conversationRows.setFollowedByAssistant(
        conversation.rootId,
        false,
      )
    )
      await this.tell(conversation, event);
  }

  private async tell(
    { rootId, ownerId }: Conversation,
    event: News['event'],
  ): Promise<void> {
    const root = await this.conversationRows.root(rootId, ownerId);
    const user = await this.users.findById(ownerId);
    // Deleted, or its project is closed to the owner: there is nothing to tell him about.
    if (root === undefined || user === undefined) return;
    const assistant = await this.tasks.get(user.assistantThreadId, ownerId);
    const news: News = {
      conversationId: rootId,
      title: root.title === '' ? null : root.title,
      event,
    };
    const { messageId } = await this.inbox.enqueue({
      recipientId: assistant.taskId,
      ownerId,
      kind: conversationNews,
      payload: { news, ...resumeOf(assistant, null) },
      revive: true,
    });
    this.logger.info('assistant told of a followed conversation', {
      rootId,
      ownerId,
      assistantId: assistant.taskId,
      messageId,
      event,
    });
  }
}
