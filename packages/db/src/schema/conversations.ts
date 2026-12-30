import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import {
  NotificationLevelSchema,
  ReasoningLevelSchema,
  type CliChoice,
  type ToolPair,
} from '@overture-os/contracts';

import { agentVersions } from './agent-versions';
import { app } from './app';
import { conversationSections } from './conversation-sections';
import {
  createdAt,
  externalJsonb,
  externalText,
  isOneOf,
  searchVector,
} from './helpers';
import { identityUsers } from './identity-users';
import { projects } from './projects';
import { runtimeTasks } from './runtime-tasks';

/** What a conversation with a CLI keeps: the computer and the folder it works in, the user's choice and its turn. */
export type ConversationCli = CliChoice & {
  /** The installation of the desktop app that runs the CLI. */
  readonly installationId: string;
  readonly placeId: string;
  /** The turn that runs; `null` — none runs. */
  readonly turn: CliTurnMark | null;
  /**
   * The seq of the last history entry before the last turn with messages began: what follows is of that turn. `null` —
   * no such turn has begun, and the CLI has got no message.
   */
  readonly lastTurnAfterSeq: number | null;
};

/** The running turn of a CLI as the server knows it. */
export interface CliTurnMark {
  readonly id: string;
  /** The number of its last accepted event; `0` — none yet. */
  readonly accepted: number;
  /** The seq of the history entry with its first message: the messages from there on are the turn's. */
  readonly fromSeq: number;
}

export const conversations = app.table(
  'conversations',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => runtimeTasks.taskId, { onDelete: 'cascade' }),
    /**
     * The conversation of the agent that started this one; null on a root — the only mark of a root
     * (data-model design-schema.md KD-1). An unchanging copy of the task's parent, kept here for the
     * partial index of the owner's list.
     */
    parentId: uuid('parent_id').references(
      (): AnyPgColumn => conversations.id,
      {
        onDelete: 'cascade',
      },
    ),
    /** The user the whole tree runs for; an unchanging copy of the task's owner. */
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    /**
     * The tool call in the parent's conversation that started this one; set exactly when `parent_id` is.
     * No FK: a call is an item of a model answer, not a row.
     */
    startCallId: text('start_call_id'),
    /**
     * Set only on a root, which the owner sees as a conversation: its title (empty until one is written)
     * and its last change, the key of the owner's list. Null on every other conversation.
     */
    title: externalText('title'),
    /**
     * The owner set the root's title by hand (a rename): no generated title replaces it (read-marks, owner's
     * decision). A column, as no other record tells where a title came from. False on every other conversation.
     */
    titleSetByHand: boolean('title_set_by_hand').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    /**
     * The version the conversation started on (data-model design-agents.md, KD-6): the one copy of its
     * definition. Never changes; the version is never deleted while a conversation points at it.
     */
    agentVersionId: uuid('agent_version_id')
      .notNull()
      .references(() => agentVersions.id, { onDelete: 'restrict' }),
    /** Name of the run: the agent's, the team member's or the one a call gave a temporary agent. */
    name: externalText('name').notNull(),
    description: externalText('description').notNull(),
    /**
     * The model the turn runs on: the start's choice (KD-3), then each choice a turn's first step adopted; the
     * executor's name in a conversation with a CLI.
     */
    model: text('model').notNull(),
    /** Set only in a conversation with a CLI; null — with a model. */
    cli: externalJsonb('cli').$type<ConversationCli>(),
    /**
     * The reasoning level the turn runs on (turn-context KD-2): the root's start writes the chosen one, every other
     * start `off`.
     */
    reasoning: text('reasoning')
      .notNull()
      .default(ReasoningLevelSchema.enum.off),
    /**
     * Set only on a root: the user's choice for the next turn, empty while there is none (turn-context KD-2). The
     * choice route writes both; the root's step that starts a turn moves them into `model` and `reasoning` and clears them.
     */
    nextModel: text('next_model'),
    nextReasoning: text('next_reasoning'),
    /** The team member of a deep agent's version a subagent run is; null otherwise. */
    subagent: text('subagent'),
    /** The owner had no earlier conversation on a version of the same agent. */
    firstRun: boolean('first_run').notNull().default(false),
    /**
     * Entries up to this one are inherited: a subagent reads them from its parent, a forked root holds a copy
     * of its source's.
     */
    forkedThroughSeq: integer('forked_through_seq'),
    /** The conversation a forked root was copied from; set only on a root, together with `forked_through_seq`. */
    forkedFromId: uuid('forked_from_id').references(
      (): AnyPgColumn => conversations.id,
      { onDelete: 'set null' },
    ),
    turns: integer('turns').notNull().default(0),
    interrupted: boolean('interrupted').notNull().default(false),
    /** Set when the agent itself finished (`complete` or `fail`). */
    closed: boolean('closed').notNull().default(false),
    /** Input tokens of the last model call; drives compaction. */
    lastInputTokens: integer('last_input_tokens'),
    /**
     * The start every request of the conversation repeats word for word: the constant prompt, the texts of the state
     * sections, the time zone and the last history entry it was built on; null until it is built and after a
     * compaction. It holds the owner's instruction and memory, so ordinary reads of a conversation do not select it.
     */
    requestStart: externalJsonb('request_start'),
    /**
     * The last provider overflow has not ended in a model answer yet (runtime-fixes design-steps.md, KD-5):
     * the compaction shows tool results by their start, and another overflow fails the agent.
     */
    overflowed: boolean('overflowed').notNull().default(false),
    /**
     * The last number given to a task of the session's list (deep-agents design-task-list.md, KD-1); never
     * goes back, so a deleted task's number is not given again.
     */
    lastTaskNumber: integer('last_task_number').notNull().default(0),
    /** Set on a root: the MCP tools the owner allowed this conversation to call without a card. */
    grantedTools: externalJsonb('granted_tools')
      .$type<ToolPair[]>()
      .notNull()
      .default([]),
    /** Set on a root: the seq of the last entry of its history the owner has seen. */
    seenThroughSeq: integer('seen_through_seq').notNull().default(0),
    /**
     * Written only on a root: the conversation's own notification level; null — the owner's default
     * (live-feed design-server.md, KD-7). A fork starts without one.
     */
    notificationLevel: text('notification_level'),
    /**
     * Set only on a root (history-organisation design-server.md, KD-1): the conversation's place in the owner's list —
     * pinned (the time, last pinned first) or in the owner's section; neither — in the dates groups. A deleted section
     * sets its conversations' reference to null.
     */
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
    sectionId: uuid('section_id').references(() => conversationSections.id, {
      onDelete: 'set null',
    }),
    /** Set only on a root, when it is created: the project the conversation belongs to; null — outside projects. */
    projectId: uuid('project_id').references(() => projects.id, {
      onDelete: 'restrict',
    }),
    /** Has a meaning only on a root: it tells the owner's assistant how its work ends and when it waits for the owner. */
    followedByAssistant: boolean('followed_by_assistant')
      .notNull()
      .default(false),
    /** Set only on a root: when the owner archived it; the place stays, so a return puts it back. */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    /** The owner's runs of an agent through its versions: the first-run mark and the chat listing's counts. */
    index('conversations_owner_version_idx').on(t.ownerId, t.agentVersionId),
    /** The past tasks of an agent across every owner (self-learning design-training.md, KD-2). */
    index('conversations_agent_version_idx').on(t.agentVersionId),
    /** The cascade from a parent conversation. */
    index('conversations_parent_idx').on(t.parentId),
    /** The forks of a conversation. */
    index('conversations_forked_from_idx').on(t.forkedFromId),
    /** The conversations of a section: the `set null` of a deleted section. */
    index('conversations_section_idx').on(t.sectionId),
    /** The conversations of a project. */
    index('conversations_project_idx').on(t.projectId),
    /** The owner's conversations, last changed first; the condition is the repository's `isRoot`. */
    index('conversations_owner_page_idx')
      .on(t.ownerId, t.updatedAt.desc(), t.id.desc())
      .where(sql`${t.parentId} IS NULL`),
    /** The titles a search finds (conversation-search KD-3); the condition is the repository's `isRoot`. */
    index('conversations_title_search_idx')
      .using('gin', searchVector(t.title))
      .where(sql`${t.parentId} IS NULL`),
    check(
      'conversations_start_call_check',
      sql`(${t.startCallId} is not null) = (${t.parentId} is not null)`,
    ),
    check(
      'conversations_root_check',
      sql`(${t.title} is not null) = (${t.parentId} is null) and (${t.updatedAt} is not null) = (${t.parentId} is null) and (${t.parentId} is null or (${t.pinnedAt} is null and ${t.sectionId} is null and ${t.archivedAt} is null and ${t.projectId} is null))`,
    ),
    /** One place at a time: a pinned conversation is in no section (KD-1, Invariant 1). */
    check(
      'conversations_place_check',
      sql`${t.pinnedAt} is null or ${t.sectionId} is null`,
    ),
    check(
      'conversations_fork_check',
      sql`${t.forkedFromId} is null or (${t.parentId} is null and ${t.forkedThroughSeq} is not null)`,
    ),
    check(
      'conversations_reasoning_check',
      isOneOf(t.reasoning, ReasoningLevelSchema.options),
    ),
    check(
      'conversations_next_reasoning_check',
      isOneOf(t.nextReasoning, ReasoningLevelSchema.options),
    ),
    check(
      'conversations_next_choice_check',
      sql`(${t.nextModel} is null) = (${t.nextReasoning} is null) and (${t.nextModel} is null or ${t.parentId} is null)`,
    ),
    check(
      'conversations_notification_level_check',
      isOneOf(t.notificationLevel, NotificationLevelSchema.options),
    ),
  ],
);
