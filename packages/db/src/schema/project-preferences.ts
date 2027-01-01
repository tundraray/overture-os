import {
  boolean,
  check,
  index,
  integer,
  primaryKey,
  uuid,
} from 'drizzle-orm/pg-core';

import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@overture-os/contracts';

import { app } from './app';
import { isWithin } from './helpers';
import { identityUsers } from './identity-users';
import { projects } from './projects';

/**
 * The settings a user keeps the same on all his computers in a project; null — each computer has its own value. A user
 * without such settings in the project has no row.
 */
export const projectPreferences = app.table(
  'project_preferences',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sidebarOpen: boolean('sidebar_open'),
    /** In pixels. */
    sidebarWidth: integer('sidebar_width'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.projectId] }),
    /** The cascade from the project. */
    index('project_preferences_project_idx').on(t.projectId),
    check(
      'project_preferences_sidebar_width_check',
      isWithin(t.sidebarWidth, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH),
    ),
  ],
);
