import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';

import {
  ControlOperations,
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
  STOP_CONVERSATION_TOOL,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';

import { refusalOf } from '../chat/send-refusal';
import { ConversationsService } from '../chat/threads/conversations.service';

import { counted, linkTo } from './work-overview-text';
import { conversationPlace, isRootAtRest } from './work-state';

const CLI_RULE =
  'A conversation with Codex or Claude Code is written to only from its own chat, and you cannot follow it.';

const MESSAGE_DESCRIPTION = [
  "Pass the user's words to another conversation of theirs. The message is sent at once, without a card, and the agent there works on it with the rights of that conversation.",
  'Write the message so that it is clear without this conversation, with every condition that stays in force.',
  `The answer says that the message is accepted, not that it is read: ${READ_WORK_TOOL} shows whether it still waits unread.`,
  'From then on you follow the conversation: it tells you when its work ends, fails or needs the user.',
  CLI_RULE,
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

const StopArgsSchema = z.object({ link: LinkSchema });

const FollowArgsSchema = z.object({
  link: LinkSchema,
  follow: z.boolean().describe('true to follow, false to stop following'),
});

const NO_CONVERSATION = refused(
  `The user has no such conversation. Take the link from ${LIST_WORK_TOOL} or ask the user which conversation they mean.`,
);

const CLI_CONVERSATION = refused(`${CLI_RULE} Give the user its link.`);

const nameOf = (root: RootSession): string => linkTo(conversationPlace(root));

/**
 * The assistant's tools for the user's other conversations: pass words, stop the work, follow it. Only the assistant's
 * class names them. The log holds ids, lengths and outcomes, never the text of a message.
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
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'assistant.steering' });
  }

  onModuleInit(): void {
    this.registry.register(this.message);
    this.registry.register(this.stop);
    this.registry.register(this.follow);
  }

  /** The user's conversation at the link, with a model or with a CLI; any other link gets one answer, so it tells nothing of its record. */
  private async targetOf(
    address: string,
    { ownerId, attendance }: ToolCaller,
  ): Promise<RootSession | ToolRefusal> {
    if (attendance.kind === 'tracker_task' && attendance.access !== 'full') {
      return refused(
        'This run was started by a task that may only read, so it does not act on other conversations. Say in your answer what you would do there.',
        'unattended',
      );
    }

    const link = parsePath(address);

    const root =
      link?.kind === 'chat'
        ? await this.conversationOps.root(link.rootId, ownerId)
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
