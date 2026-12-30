import { Inject } from '@nestjs/common';

import {
  ASSISTANT_BUILTIN_KEY,
  FOLLOW_CONVERSATION_TOOL,
  LIST_WORK_TOOL,
  MANAGE_ACTIVITY_TOOL,
  MESSAGE_CONVERSATION_TOOL,
  READ_SKILL_TOOL,
  READ_WORK_TOOL,
  STOP_CONVERSATION_TOOL,
  subAgentPath,
  threadPath,
  type BuiltinKey,
} from '@overture-os/contracts';
import { AssistantActivitiesRepository } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { descriptionOf } from '../session/sessions';
import type { CatalogueLines } from '../start/chat-listing';
import type { RecordHeader } from '../start/record-library';
import type { RunDefinition, RunStart } from '../start/run-definition';

import { ChatAgent } from './chat-agent';
import type { InstructionBlocks } from './prompt-blocks';
import { writtenTurn } from './step/schedule-grant';
import type { ToldActivities } from './step/state-message';

/** How many activities the model is told of on every step; `list_work` names every open one. */
const OPEN_TOLD = 20;
const CLOSED_TOLD = 10;

/**
 * The assistant: the root of a user's one permanent conversation. It works without skills, reads all the user's work in
 * progress, keeps its activities, steers the user's other conversations, and its open card parks only its own call.
 */
export class AssistantAgent extends ChatAgent {
  @Inject(AssistantActivitiesRepository)
  readonly activityRows!: Pick<
    AssistantActivitiesRepository,
    'latestOpen' | 'latestClosed'
  >;

  override get cardHolds(): boolean {
    return false;
  }

  /** The conversation is permanent, so a new version of the record reaches it at the start of a turn. */
  override get followedRecord(): BuiltinKey {
    return ASSISTANT_BUILTIN_KEY;
  }

  /**
   * The conversation is permanent, so a card names the user's last message, not the first one, and in a turn news
   * opened, the conversation the news is of.
   */
  override async cardDescription(): Promise<string> {
    const { taskId } = this.task;
    const turn = await writtenTurn(this.history, taskId);
    const spoken = turn.some(
      ({ kind }) => kind === 'task' || kind === 'user_message',
    );
    const news = turn
      .flatMap((entry) =>
        entry.kind === 'notice' && entry.content.news !== undefined
          ? [entry.content.news]
          : [],
      )
      .at(-1);
    if (!spoken && news !== undefined)
      return descriptionOf(news.title ?? threadPath(news.conversationId));
    const last = await this.history.lastMessage(taskId);
    if (last === undefined)
      throw new Error(`Assistant ${taskId} asks before any message`);
    const { text, files } = last.content;
    return descriptionOf(
      text.trim() === '' ? files.map(({ name }) => name).join(', ') : text,
    );
  }

  /** An agent of the assistant is an item of work, so its report comes with the address of it. */
  override reportPath(agentId: string): string {
    return subAgentPath(this.task.taskId, agentId);
  }

  protected override get kindTools(): readonly string[] {
    return [
      ...super.kindTools.filter((tool) => tool !== READ_SKILL_TOOL),
      LIST_WORK_TOOL,
      READ_WORK_TOOL,
      MANAGE_ACTIVITY_TOOL,
      MESSAGE_CONVERSATION_TOOL,
      STOP_CONVERSATION_TOOL,
      FOLLOW_CONVERSATION_TOOL,
    ];
  }

  /** The skills an administrator pinned to the record's version are left out. */
  protected override definitionOf(run: RunStart): RunDefinition {
    return { ...super.definitionOf(run), skills: [] };
  }

  /** The assistant's name stands before the user's own instruction, so a new name reaches the model like an edit of it. */
  override async instructionBlocks(
    ctx: StepContext,
  ): Promise<InstructionBlocks> {
    const { organisation, personal } = await super.instructionBlocks(ctx);
    const name = await this.promptBlocks.assistantName(ctx);
    return {
      organisation,
      personal: personal === null ? name : `${name}\n\n${personal}`,
    };
  }

  override async activities({ taskId }: StepContext): Promise<ToldActivities> {
    const { ownerId } = this.caller;
    const [open, closed] = await Promise.all([
      this.activityRows.latestOpen(ownerId, OPEN_TOLD),
      this.activityRows.latestClosed(ownerId, CLOSED_TOLD),
    ]);
    return { rootId: taskId, open, closed };
  }

  override catalogueLines(
    ctx: StepContext,
    headers: readonly RecordHeader[],
  ): Promise<CatalogueLines> {
    return super.catalogueLines(
      ctx,
      headers.filter((header) => header.kind !== 'skill'),
    );
  }
}
