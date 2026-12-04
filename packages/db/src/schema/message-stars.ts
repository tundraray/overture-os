import { type SQL, sql } from 'drizzle-orm';
import {
  alias,
  foreignKey,
  integer,
  primaryKey,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './app';
import { conversations } from './conversations';
import { createdAt } from './helpers';
import { messages, messageText } from './messages';
import { runtimeTasks } from './runtime-tasks';

/**
 * A star of an employee on a message of theirs (composer-context design-server.md, Data Model, KD-4): one row per
 * starred `task` or `user_message` entry, keyed by the entry and going with it by cascade. The owner is the
 * conversation's; a fork copies no star. The primary key is the key of the reference and serves as its index.
 */
export const messageStars = app.table(
  'message_stars',
  {
    conversationId: uuid('conversation_id').notNull(),
    seq: integer('seq').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.seq] }),
    foreignKey({
      name: 'message_stars_message_fk',
      columns: [t.conversationId, t.seq],
      foreignColumns: [messages.conversationId, messages.seq],
    }).onDelete('cascade'),
  ],
);

const star = alias(messageStars, 'star');
const starred = alias(messages, 'starred');
const starredPlace = alias(conversations, 'starred_place');
const starredTask = alias(runtimeTasks, 'starred_task');

/**
 * The text is starred (KD-4, Invariant 5): a star lies on at least one message of the owner with this text in a
 * live conversation. One expression for the history page and for the feed's window.
 */
export const isStarredText = (ownerId: string, text: SQL): SQL =>
  sql`exists (
    select 1 from ${messageStars} ${star}
    join ${messages} ${starred}
      on ${starred.conversationId} = ${star.conversationId} and ${starred.seq} = ${star.seq}
    join ${conversations} ${starredPlace} on ${starredPlace.id} = ${star.conversationId}
    join ${runtimeTasks} ${starredTask} on ${starredTask.taskId} = ${starredPlace.id}
    where ${starredPlace.ownerId} = ${ownerId} and ${starredTask.deletedAt} is null
      and ${messageText(starred.content)} = ${text})`;
