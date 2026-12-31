import { sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  conversations,
  messages,
  messageStars,
  messageText,
  runtimeTasks,
} from '../schema';

import { seesRootProject } from './project-visibility';

const star = alias(messageStars, 'star');
const starred = alias(messages, 'starred');
const starredPlace = alias(conversations, 'starred_place');
const starredTask = alias(runtimeTasks, 'starred_task');

/**
 * The text is starred: a star lies on at least one message of the owner with this text in a
 * live conversation whose project he sees. One expression for the history page and for the feed's window.
 */
export const isStarredText = (ownerId: string, text: SQL): SQL =>
  sql`exists (
    select 1 from ${messageStars} ${star}
    join ${messages} ${starred}
      on ${starred.conversationId} = ${star.conversationId} and ${starred.seq} = ${star.seq}
    join ${conversations} ${starredPlace} on ${starredPlace.id} = ${star.conversationId}
    join ${runtimeTasks} ${starredTask} on ${starredTask.taskId} = ${starredPlace.id}
    where ${starredPlace.ownerId} = ${ownerId} and ${starredTask.deletedAt} is null
      and ${seesRootProject(starredPlace.projectId, ownerId)}
      and ${messageText(starred.content)} = ${text})`;
