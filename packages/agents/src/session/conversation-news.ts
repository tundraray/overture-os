import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  ActivityStatusSchema,
  AgentMessageKindSchema,
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  TrackerRuleSchema,
  type ConversationNews as News,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  IdentityUsersRepository,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
  type UnansweredRunRow,
} from '@overture-os/db';
import {
  Inbox,
  isFinished,
  TaskControl,
  type StepMessage,
  type Task,
} from '@overture-os/runtime';

import { AGENTS_LOGGER } from '../shared';

import { MessageMarksSchema } from './message-marks';
import { resumeOf } from './resume';
import { isQuestion, TrackerWorkSchema } from './task-tree';

const { user_message: userMessage, conversation_news: conversationNews } =
  AgentMessageKindSchema.enum;

/** The conversation something happened in. */
interface Conversation {
  readonly rootId: string;
  readonly ownerId: string;
}

/** What goes on in a conversation at the moment its root answers. */
interface Work {
  readonly rootId: string;
  readonly tree: readonly Pick<Task, 'taskId' | 'type' | 'status' | 'input'>[];
  /** The queue of the root. */
  readonly waiting: readonly Pick<StepMessage, 'kind' | 'payload'>[];
}

/**
 * Whether an answer of the root ends the work: no subagent or script under it works, and nothing waits in its queue
 * that it is going to answer. With `trackerTaskId` only the work for that tracker task counts: the agents and the
 * scripts started for it, their reports, and its own message.
 */
function isWorkFinished(
  { rootId, tree, waiting }: Work,
  trackerTaskId?: string,
): boolean {
  const started = tree.filter(
    (task) =>
      task.taskId !== rootId &&
      !isQuestion(task) &&
      (trackerTaskId === undefined ||
        TrackerWorkSchema.parse(task.input).trackerTaskIds?.includes(
          trackerTaskId,
        ) === true),
  );

  const isAwaited = ({ kind, payload }: Work['waiting'][number]): boolean => {
    if (kind !== userMessage && kind !== CHILD_FINISHED_KIND) return false;
    if (trackerTaskId === undefined) return true;
    if (kind === userMessage) {
      return MessageMarksSchema.parse(payload).trackerTaskId === trackerTaskId;
    }

    const ended = ChildFinishedPayloadSchema.parse(payload).taskId;
    return started.some(({ taskId }) => taskId === ended);
  };

  return (
    started.every(({ status }) => isFinished(status)) &&
    !waiting.some(isAwaited)
  );
}

/**
 * Who learns what happens in a conversation: the assistant, when it follows the conversation, by a message in its
 * queue, and the runs of the tracker tasks that wait for their answer there. Every method writes in the caller's
 * transaction.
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
    @Inject(TrackerTaskRunsRepository)
    private readonly taskRuns: Pick<
      TrackerTaskRunsRepository,
      'unansweredIn' | 'setAnswer'
    >,
    @Inject(TrackerTasksRepository)
    private readonly trackerTasks: Pick<TrackerTasksRepository, 'change'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.conversation-news' });
  }

  /**
   * The root answered with the message `answerSeq`. When that ends the work, the assistant learns it and follows no
   * more; each run of a tracker task whose work it ends gets the message as its answer.
   */
  async answered({
    answerSeq,
    ...conversation
  }: Conversation & { readonly answerSeq: number }): Promise<void> {
    const { rootId, ownerId } = conversation;
    const followed = await this.conversationRows.followedByAssistant(rootId);
    const runs = await this.taskRuns.unansweredIn(rootId);
    if (!followed && runs.length === 0) return;

    const work: Work = {
      rootId,
      tree: await this.tasks.listTree(rootId, ownerId),
      waiting: await this.inbox.listPending(rootId, ownerId),
    };

    if (followed && isWorkFinished(work)) {
      await this.tellEnd(conversation, 'finished');
    }

    for (const run of runs) {
      if (isWorkFinished(work, run.openedByTask ? undefined : run.task.id)) {
        await this.answerRun(run, { rootId, answerSeq });
      }
    }
  }

  /** The run gets its answer; an activity in progress whose only run this was is done. */
  private async answerRun(
    { runId, task }: UnansweredRunRow,
    { rootId, answerSeq }: { rootId: string; answerSeq: number },
  ): Promise<void> {
    await this.taskRuns.setAnswer(runId, answerSeq);
    const rule = TrackerRuleSchema.nullable().parse(task.rule);

    const done =
      rule?.kind === 'once' &&
      task.nextRunAt === null &&
      task.status === ActivityStatusSchema.enum.in_progress;

    await this.trackerTasks.change(
      task.id,
      done ? { status: ActivityStatusSchema.enum.done } : {},
    );

    this.logger.info('task run answered', {
      trackerTaskId: task.id,
      runId,
      ownerId: task.ownerId,
      rootId,
      answerSeq,
      activityDone: done,
    });
  }

  /** The root failed: the assistant learns it and follows no more. */
  failed(conversation: Conversation): Promise<void> {
    return this.tellEnd(conversation, 'failed');
  }

  /** An agent of the conversation opened a card; the assistant goes on following. */
  async needsDecision(conversation: Conversation): Promise<void> {
    if (await this.conversationRows.followedByAssistant(conversation.rootId)) {
      await this.tell(conversation, 'needs_decision');
    }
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
    ) {
      await this.tell(conversation, event);
    }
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
