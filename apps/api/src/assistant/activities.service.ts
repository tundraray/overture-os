import { Injectable } from '@nestjs/common';

import {
  ActivityStatusSchema,
  SendRefusalSchema,
  type ActivityCall,
  type ActivitySummary,
  type ActivityView,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  RuntimeTasksRepository,
  TrackerTasksRepository,
  type ActivityListRow,
  type ActivityRow,
  type TrackerTaskRunListRow,
} from '@overture-os/db';

import { httpError } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import { TaskReader } from '../tracker/task-reader';
import { stateOf, whenOf } from '../tracker/tracker-view';

import { ActivityLinksService } from './activity-links.service';
import { shownStatus, targetsOf, type LinkedWork } from './activity-state';

type Written<Action extends ActivityCall['action']> = Omit<
  Extract<ActivityCall, { action: Action }>,
  'action' | 'activity' | 'links'
> & {
  /** The addresses the entry links to. */
  readonly links: readonly string[];
};

const { in_progress } = ActivityStatusSchema.enum;

function summaryOf(
  row: ActivityListRow,
  work: LinkedWork,
  lastRuns: ReadonlyMap<string, TrackerTaskRunListRow>,
): ActivitySummary {
  const when = whenOf(row);
  return {
    id: row.id,
    title: row.title,
    status: shownStatus(row, work),
    time:
      when === null
        ? null
        : {
            when,
            nextRunAt: row.nextRunAt?.toISOString() ?? null,
            paused: row.paused,
            lastRefusal: SendRefusalSchema.nullable().parse(
              lastRuns.get(row.id)?.run.refusal ?? null,
            ),
          },
    lastEntry: { text: row.lastEntry, at: row.updatedAt.toISOString() },
  };
}

/**
 * The activities the assistant leads for a user. It writes the activity and its entry in the caller's transaction, and
 * derives from the linked work what the user sees at every read; the stored status changes only with an entry.
 */
@Injectable()
export class ActivitiesService {
  constructor(
    private readonly activities: AssistantActivitiesRepository,
    private readonly links: ActivityLinksService,
    private readonly tasks: RuntimeTasksRepository,
    private readonly trackerTasks: TrackerTasksRepository,
    private readonly taskReader: TaskReader,
  ) {}

  start(
    ownerId: string,
    { title, goal, entry, status = in_progress, links }: Written<'start'>,
  ): Promise<ActivityRow> {
    return this.activities.insert(
      { ownerId, title, goal, status },
      { text: entry, status: status === in_progress ? null : status, links },
    );
  }

  /** `undefined` — the user has no such activity. */
  async update(
    id: string,
    ownerId: string,
    { entry, links, ...change }: Written<'update'>,
  ): Promise<ActivityRow | undefined> {
    const before = await this.activities.findOwned(id, ownerId);
    if (before === undefined) return undefined;

    const status =
      change.status === undefined || change.status === before.status
        ? null
        : change.status;

    return this.activities.update(id, ownerId, change, {
      text: entry,
      status,
      links,
    });
  }

  async list(ownerId: string): Promise<ActivitySummary[]> {
    const rows = await this.activities.listOwned(ownerId);

    const [work, lastRuns] = await Promise.all([
      this.linkedWork(rows, ownerId),
      this.taskReader.lastRuns(
        rows.map(({ id }) => id),
        ownerId,
      ),
    ]);

    return rows.map((row) => summaryOf(row, work, lastRuns));
  }

  async view(id: string, ownerId: string): Promise<ActivityView> {
    const row = isUuid(id)
      ? await this.activities.findOwned(id, ownerId)
      : undefined;

    if (row === undefined) throw httpError('ACTIVITY_NOT_FOUND');

    const [work, lastRuns, entries, shown] = await Promise.all([
      this.linkedWork([row], ownerId),
      this.taskReader.lastRuns([id], ownerId),
      this.activities.entries(id, ownerId),
      this.links.shown(row.links, ownerId),
    ]);

    return {
      ...summaryOf(row, work, lastRuns),
      goal: row.goal,
      entries: entries.map((entry) => ({
        id: entry.id,
        at: entry.createdAt.toISOString(),
        text: entry.text,
        status: entry.status,
        links: entry.links.flatMap((link) => shown.get(link) ?? []),
      })),
    };
  }

  /** The work behind the links of the activities in progress: only their status depends on it. */
  private async linkedWork(
    rows: readonly ActivityListRow[],
    ownerId: string,
  ): Promise<LinkedWork> {
    const targets = targetsOf(
      rows
        .filter(({ status }) => status === in_progress)
        .flatMap(({ links }) => links),
    );

    const rootIds = [
      ...new Set(
        targets.flatMap((target) =>
          target.kind === 'chat' || target.kind === 'agent'
            ? [target.rootId]
            : [],
        ),
      ),
    ];

    const taskIds = new Set(
      targets.flatMap((target) => (target.kind === 'task' ? [target.id] : [])),
    );

    const [trees, unfinished, waitingTaskIds] = await Promise.all([
      this.tasks.listTrees(rootIds, ownerId),
      this.tasks.listUnfinished(rootIds, ownerId),
      this.waitingAmong([...taskIds], ownerId),
    ]);

    return { trees, unfinished, waitingTaskIds };
  }

  private async waitingAmong(
    taskIds: readonly string[],
    ownerId: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await Promise.all(
      taskIds.map((id) => this.trackerTasks.findListed(id, ownerId)),
    );

    const readings = await this.taskReader.read(
      rows.flatMap((row) => row ?? []),
      ownerId,
    );

    return new Set(
      readings
        .filter((reading) => stateOf(reading) === 'waiting_for_you')
        .map(({ row }) => row.task.id),
    );
  }
}
