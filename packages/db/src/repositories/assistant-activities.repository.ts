import { and, desc, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm';

import {
  ActivityStatusSchema,
  type ActivityStatus,
} from '@overture-os/contracts';

import type { Db } from '../db';
import { trackerTaskEvents, trackerTasks } from '../schema';

const ACTIVITY_COLUMNS = {
  id: trackerTasks.id,
  title: trackerTasks.title,
  goal: trackerTasks.instruction,
  status: sql<ActivityStatus>`${trackerTasks.status}`,
  nextRunAt: trackerTasks.nextRunAt,
  updatedAt: trackerTasks.updatedAt,
};

/** An activity with its goal and its stored status. */
export type ActivityRow = {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly status: ActivityStatus;
  /** Its next run; null while it is paused and when none is ahead. */
  readonly nextRunAt: Date | null;
  readonly updatedAt: Date;
};

/** An activity with its time, its last entry and the addresses all its entries link to. */
export type ActivityListRow = ActivityRow &
  Readonly<
    Pick<
      typeof trackerTasks.$inferSelect,
      'rule' | 'timeZone' | 'endsOn' | 'paused' | 'access'
    >
  > & {
    readonly lastEntry: string;
    readonly lastEntryAt: Date;
    readonly links: readonly string[];
  };

export type ActivityEntryRow = {
  readonly id: string;
  readonly text: string;
  /** The status the entry changed the activity to; `null` — it changed none. */
  readonly status: ActivityStatus | null;
  readonly links: readonly string[];
  readonly createdAt: Date;
};

export type NewActivityEntry = Pick<
  ActivityEntryRow,
  'text' | 'status' | 'links'
>;

/** The assistant's own activities; a task of the user is as absent here as a missing row. */
const ownedBy = (ownerId: string) =>
  and(eq(trackerTasks.ownerId, ownerId), eq(trackerTasks.ledBy, 'assistant'));

const ownedActivity = (id: string, ownerId: string) =>
  and(eq(trackerTasks.id, id), ownedBy(ownerId));

const { in_progress, needs_decision } = ActivityStatusSchema.enum;
const OPEN = [in_progress, needs_decision];

/**
 * Drizzle queries of the assistant's activities and their progress entries, which are rows of `tracker_tasks` and
 * `tracker_task_events` led by the assistant. Every read and write is under the activity's owner. A row is written with
 * an entry in one transaction; a run of the activity and its answer raise `updated_at` too.
 */
export class AssistantActivitiesRepository {
  constructor(private readonly db: Db) {}

  /** Starts an activity with its first entry. */
  async insert(
    row: Pick<ActivityRow, 'title' | 'goal' | 'status'> & {
      readonly ownerId: string;
    },
    entry: NewActivityEntry,
  ): Promise<ActivityRow> {
    const [inserted] = await this.db.client
      .insert(trackerTasks)
      .values({
        ownerId: row.ownerId,
        ledBy: 'assistant',
        title: row.title,
        instruction: row.goal,
        status: row.status,
      })
      .returning(ACTIVITY_COLUMNS);

    if (inserted === undefined) {
      throw new Error('tracker_tasks insert returned no activity');
    }

    await this.insertEntry(inserted.id, entry);
    return inserted;
  }

  /** Writes an entry and the named fields; `undefined` for another owner's activity or a missing one. */
  async update(
    id: string,
    ownerId: string,
    change: Partial<Pick<ActivityRow, 'title' | 'goal' | 'status'>>,
    entry: NewActivityEntry,
  ): Promise<ActivityRow | undefined> {
    const [row] = await this.db.client
      .update(trackerTasks)
      .set({
        title: change.title,
        instruction: change.goal,
        status: change.status,
        updatedAt: sql`now()`,
      })
      .where(ownedActivity(id, ownerId))
      .returning(ACTIVITY_COLUMNS);

    if (row !== undefined) await this.insertEntry(id, entry);

    return row;
  }

  /** Deletes the owner's activity with its entries; false for another owner's or a missing one. */
  async delete(id: string, ownerId: string): Promise<boolean> {
    const deleted = await this.db.client
      .delete(trackerTasks)
      .where(ownedActivity(id, ownerId))
      .returning({ id: trackerTasks.id });

    return deleted.length > 0;
  }

  async findOwned(
    id: string,
    ownerId: string,
  ): Promise<ActivityListRow | undefined> {
    const [row] = await this.listRows(ownedActivity(id, ownerId));
    return row;
  }

  /** Every activity of the owner, the last changed first. */
  listOwned(ownerId: string): Promise<ActivityListRow[]> {
    return this.listRows(ownedBy(ownerId)).orderBy(
      desc(trackerTasks.updatedAt),
      desc(trackerTasks.id),
    );
  }

  /** The owner's open activities, the last started first: an entry does not move them. */
  latestOpen(ownerId: string, limit: number): Promise<ActivityRow[]> {
    return this.db.client
      .select(ACTIVITY_COLUMNS)
      .from(trackerTasks)
      .where(and(ownedBy(ownerId), inArray(trackerTasks.status, OPEN)))
      .orderBy(desc(trackerTasks.createdAt), desc(trackerTasks.id))
      .limit(limit);
  }

  /** The owner's closed activities, the last changed first. */
  latestClosed(ownerId: string, limit: number): Promise<ActivityRow[]> {
    return this.db.client
      .select(ACTIVITY_COLUMNS)
      .from(trackerTasks)
      .where(and(ownedBy(ownerId), notInArray(trackerTasks.status, OPEN)))
      .orderBy(desc(trackerTasks.updatedAt), desc(trackerTasks.id))
      .limit(limit);
  }

  /** The entries of the owner's activity, the latest first. */
  entries(id: string, ownerId: string): Promise<ActivityEntryRow[]> {
    return this.db.client
      .select({
        id: trackerTaskEvents.id,
        text: trackerTaskEvents.text,
        status: sql<ActivityStatus | null>`${trackerTaskEvents.status}`,
        links: trackerTaskEvents.links,
        createdAt: trackerTaskEvents.createdAt,
      })
      .from(trackerTaskEvents)
      .innerJoin(trackerTasks, eq(trackerTasks.id, trackerTaskEvents.taskId))
      .where(ownedActivity(id, ownerId))
      .orderBy(desc(trackerTaskEvents.createdAt));
  }

  private async insertEntry(
    taskId: string,
    { text, status, links }: NewActivityEntry,
  ): Promise<void> {
    await this.db.client.insert(trackerTaskEvents).values({
      taskId,
      text,
      status,
      links: [...links],
      // Two entries of one transaction keep their order.
      createdAt: sql`clock_timestamp()`,
    });
  }

  private listRows(where: SQL | undefined) {
    const last = this.db.client
      .select({
        text: trackerTaskEvents.text,
        createdAt: trackerTaskEvents.createdAt,
      })
      .from(trackerTaskEvents)
      .where(eq(trackerTaskEvents.taskId, trackerTasks.id))
      .orderBy(desc(trackerTaskEvents.createdAt))
      .limit(1)
      .as('last');

    return this.db.client
      .select({
        ...ACTIVITY_COLUMNS,
        rule: trackerTasks.rule,
        timeZone: trackerTasks.timeZone,
        endsOn: trackerTasks.endsOn,
        paused: trackerTasks.paused,
        access: trackerTasks.access,
        lastEntry: last.text,
        lastEntryAt: last.createdAt,
        links: sql<
          string[]
        >`array(select distinct link from ${trackerTaskEvents} entry, unnest(entry.links) link where entry.task_id = ${trackerTasks.id})`,
      })
      .from(trackerTasks)
      .innerJoinLateral(last, sql`true`)
      .where(where)
      .$dynamic();
  }
}
