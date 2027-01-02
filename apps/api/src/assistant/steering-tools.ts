import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';

import {
  ControlOperations,
  ConversationFiles,
  ConversationOperations,
  done,
  isQuestion,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
  type OutsideAgentTool,
  type RootSession,
  type ToolCaller,
  type ToolRefusal,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  CHAT_TASK_TYPE,
  ChatTextSchema,
  CLI_AGENT_TASK_TYPE,
  FOLLOW_CONVERSATION_TOOL,
  LIST_WORK_TOOL,
  MESSAGE_CONVERSATION_TOOL,
  parsePath,
  READ_WORK_TOOL,
  START_CONVERSATION_TOOL,
  STOP_CONVERSATION_TOOL,
  threadPath,
  ThreadTitleSchema,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  ConversationsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';

import { ConversationsService, refusalOf } from '../chat';

import { activityIdOf, NO_ACTIVITY } from './activity-address';
import { activityFeedText } from './activity-feed-text';
import { ActivityFeedService } from './activity-feed.service';
import { trackerTaskIdOf } from './list-work-tool';
import { counted, linkTo, readLine } from './work-overview-text';
import { WorkOverviewService } from './work-overview.service';
import { conversationPlace, isRootAtRest } from './work-state';

const CLI_RULE =
  'A conversation with Codex or Claude Code is written to only from its own chat, and you cannot follow it.';

const MESSAGE_DESCRIPTION = [
  `Pass the user's words to another conversation of theirs that is already there; ${START_CONVERSATION_TOOL} begins a new one. The message is sent at once, without a card, and the agent there works on it with the rights of that conversation.`,
  'Write the message so that it is clear without this conversation, with every condition that stays in force.',
  `The answer says that the message is accepted, not that it is read: ${READ_WORK_TOOL} shows whether it still waits unread.`,
  'From then on you follow the conversation: it tells you when its work ends, fails or needs the user.',
  CLI_RULE,
].join('\n');

const START_DESCRIPTION = [
  'Begin a new chat of the user with its title and its first message. Use it only when the user asks for a new conversation or chat. Work the user calls a task or wants at a time is not for it.',
  'The agent there does not see this conversation. Write in the message all it needs: the goal, the limits, the materials with their links and what is already decided.',
  'With activity the whole feed of that activity goes along as a file: name it when the user wants the new chat to have what was said.',
  `The chat is begun at once, without a card, and you follow it: it tells you when its work ends, fails or needs the user. Then read its last answer with ${READ_WORK_TOOL}.`,
].join('\n');

const STOP_DESCRIPTION =
  'Stop the work of another conversation of the user: its agent, all its sub-agents and scripts, its open cards included. The conversation stays, and a new message starts it again.';

const FOLLOW_DESCRIPTION = [
  'Follow another conversation of the user, or stop following it. A conversation you follow tells you once when its work ends or fails, and each time it needs the user.',
  CLI_RULE,
].join('\n');

const LinkSchema = z
  .string()
  .describe(
    `The link of the conversation, /chat/{id}, as ${LIST_WORK_TOOL}, ${READ_WORK_TOOL} or a mention of the user writes it`,
  );

const MessageArgsSchema = z.object({
  link: LinkSchema,
  message: ChatTextSchema.describe('The text of the message'),
});

const StartArgsSchema = z.object({
  title: ThreadTitleSchema.describe('The title of the new chat'),
  message: ChatTextSchema.describe('The task for the agent of the new chat'),
  activity: z
    .string()
    .optional()
    .describe(
      'The address of your activity whose feed goes along, /chat/{id}?activity={id}',
    ),
});

const StopArgsSchema = z.object({ link: LinkSchema });

const FollowArgsSchema = z.object({
  link: LinkSchema,
  follow: z.boolean().describe('true to follow, false to stop following'),
});

const NO_CONVERSATION = refused(
  `The user has no such conversation. Take the link from ${LIST_WORK_TOOL} or ask the user which conversation they mean.`,
);

const CLI_CONVERSATION = refused(`${CLI_RULE} Give the user its link.`);

/** The refusal of a run at its time that may only read; `null` — the turn may act on other conversations. */
const refusalIn = ({ attendance }: ToolCaller): ToolRefusal | null =>
  attendance.kind === 'tracker_task' && attendance.access !== 'full'
    ? refused(
        'This run was started by a task that may only read, so it does not act on other conversations. Say in your answer what you would do there.',
        'unattended',
      )
    : null;

/** The feed of an activity as a file for the first message of a conversation. */
interface FeedFile {
  readonly activityId: string;
  /** How many items the feed has. */
  readonly feed: number;
  readonly name: string;
  readonly text: string;
}

const nameOf = (root: RootSession): string => linkTo(conversationPlace(root));

/**
 * The assistant's tools for the user's other conversations: pass words, begin a new one, stop the work, follow it. Only
 * the assistant's class names them. The log holds ids, lengths and outcomes, never the text of a message.
 */
@Injectable()
export class SteeringTools implements OnModuleInit {
  private readonly logger: Logger;

  private readonly message: InCommitAgentTool<
    z.infer<typeof MessageArgsSchema>
  > = {
    name: MESSAGE_CONVERSATION_TOOL,
    description: MESSAGE_DESCRIPTION,
    argsSchema: MessageArgsSchema,
    mode: 'in_commit',
    loggedArgs: ({ link, message: text }) => ({ link, chars: text.length }),
    execute: async ({ args, caller, callId, installationId }) => {
      const target = await this.chatOf(args.link, caller);
      if ('kind' in target) return target;

      const sent = await this.chats
        .sendWithoutKey(
          target.rootId,
          caller.ownerId,
          { text: args.message, installationId: installationId ?? null },
          { fromAssistant: true },
        )
        .catch((error: unknown) => {
          if (refusalOf(error) === 'conversation_closed') {
            return NO_CONVERSATION;
          }

          throw error;
        });

      if ('kind' in sent) return sent;

      this.logger.info('message passed to a conversation', {
        agentId: caller.agentId,
        callId,
        conversationId: target.rootId,
        messageId: sent.messageId,
        chars: args.message.length,
      });

      return done(
        `Accepted by ${nameOf(target)}, not read yet. You follow this conversation now.`,
      );
    },
  };

  private readonly start: InCommitAgentTool<
    z.infer<typeof StartArgsSchema>,
    FeedFile | ToolRefusal | null
  > = {
    name: START_CONVERSATION_TOOL,
    description: START_DESCRIPTION,
    argsSchema: StartArgsSchema,
    mode: 'in_commit',
    loggedArgs: ({ title, message: text, activity }) => ({
      titleChars: title.length,
      chars: text.length,
      activityId: activityIdOf(activity),
    }),
    /** The file of the activity's feed, read before the transaction; `null` — the call names no activity. */
    prepare: async ({ args: { activity }, caller }) =>
      activity === undefined ? null : this.feedFile(activity, caller),
    execute: async ({
      args: { title, message: text },
      caller,
      callId,
      installationId,
      prepared,
    }) => {
      const refusal = refusalIn(caller);
      if (refusal !== null) return refusal;
      if (prepared !== null && 'kind' in prepared) return prepared;

      const files =
        prepared === null
          ? []
          : [
              await this.files.upload({
                ownerId: caller.ownerId,
                name: prepared.name,
                bytes: Buffer.from(prepared.text),
                declaredType: 'text/plain',
              }),
            ];

      const conversationId = randomUUID();

      await this.chats.sendWithoutKey(
        conversationId,
        caller.ownerId,
        {
          text,
          installationId: installationId ?? null,
          files: files.map(({ id }) => id),
        },
        { fromAssistant: true, title },
      );

      this.logger.info('conversation begun', {
        agentId: caller.agentId,
        callId,
        conversationId,
        chars: text.length,
        activityId: prepared?.activityId,
        feed: prepared?.feed,
      });

      return done(
        `Begun: ${linkTo({ name: title, path: threadPath(conversationId) })}. The agent there works on your message, and you follow this conversation now.`,
      );
    },
  };

  private readonly stop: OutsideAgentTool<z.infer<typeof StopArgsSchema>> = {
    name: STOP_CONVERSATION_TOOL,
    description: STOP_DESCRIPTION,
    argsSchema: StopArgsSchema,
    mode: 'outside',
    execute: async ({ args, caller, callId }) => {
      const target = await this.targetOf(args.link, caller);
      if ('kind' in target) return target;

      const { rootId, ownerId } = target;
      const unfinished = await this.tasks.listUnfinished([rootId], ownerId);

      const stoppedIds = new Set(
        await this.control.stop({ agentId: rootId, ownerId }),
      );

      await this.conversations.setFollowedByAssistant(rootId, false);

      const stopped = unfinished.filter(
        (task) =>
          stoppedIds.has(task.taskId) &&
          !isQuestion(task) &&
          !isRootAtRest(task),
      ).length;

      this.logger.info('conversation stopped', {
        agentId: caller.agentId,
        callId,
        conversationId: rootId,
        stopped,
      });

      return done(
        stopped === 0
          ? `Nothing was working in ${nameOf(target)}.`
          : `Stopped in ${nameOf(target)}: ${counted(stopped, 'agent or script', 'agents and scripts')}.`,
      );
    },
  };

  private readonly follow: InCommitAgentTool<z.infer<typeof FollowArgsSchema>> =
    {
      name: FOLLOW_CONVERSATION_TOOL,
      description: FOLLOW_DESCRIPTION,
      argsSchema: FollowArgsSchema,
      mode: 'in_commit',
      execute: async ({ args, caller }) => {
        const target = await this.chatOf(args.link, caller);
        if ('kind' in target) return target;

        await this.conversations.setFollowedByAssistant(
          target.rootId,
          args.follow,
        );

        return done(
          `You ${args.follow ? 'follow' : 'do not follow'} ${nameOf(target)} now.`,
        );
      },
    };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ControlOperations) private readonly control: ControlOperations,
    private readonly chats: ConversationsService,
    private readonly conversations: ConversationsRepository,
    private readonly tasks: RuntimeTasksRepository,
    private readonly activities: AssistantActivitiesRepository,
    private readonly feeds: ActivityFeedService,
    private readonly overviews: WorkOverviewService,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'assistant.steering' });
  }

  onModuleInit(): void {
    this.registry.register(this.message);
    this.registry.register(this.start);
    this.registry.register(this.stop);
    this.registry.register(this.follow);
  }

  /** The feed of the user's activity at the address, as it is now. */
  private async feedFile(
    address: string,
    { ownerId, attendance }: ToolCaller,
  ): Promise<FeedFile | ToolRefusal> {
    const activityId = activityIdOf(address);

    const row =
      activityId === undefined
        ? undefined
        : await this.activities.findOwned(activityId, ownerId);

    if (row === undefined) return NO_ACTIVITY;

    const feed = await this.feeds.read(row.id, ownerId);

    const moment = {
      readAt: new Date(),
      timeZone: await this.overviews.timeZone(
        ownerId,
        trackerTaskIdOf(attendance),
      ),
    };

    return {
      activityId: row.id,
      feed: feed.length,
      name: `${row.title}.txt`,
      text: `${readLine(moment)}\n${activityFeedText(feed, moment)}`,
    };
  }

  /** The user's conversation at the link, with a model or with a CLI; any other link gets one answer, so it tells nothing of its record. */
  private async targetOf(
    address: string,
    caller: ToolCaller,
  ): Promise<RootSession | ToolRefusal> {
    const refusal = refusalIn(caller);
    if (refusal !== null) return refusal;

    const link = parsePath(address);

    const root =
      link?.kind === 'chat'
        ? await this.conversationOps.root(link.rootId, caller.ownerId)
        : undefined;

    return root?.type === CHAT_TASK_TYPE || root?.type === CLI_AGENT_TASK_TYPE
      ? root
      : NO_CONVERSATION;
  }

  /** The conversation at the link that takes the assistant's words and tells it the news: one with a model. */
  private async chatOf(
    address: string,
    caller: ToolCaller,
  ): Promise<RootSession | ToolRefusal> {
    const target = await this.targetOf(address, caller);
    return 'type' in target && target.type === CLI_AGENT_TASK_TYPE
      ? CLI_CONVERSATION
      : target;
  }
}
