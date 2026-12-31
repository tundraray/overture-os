import { Injectable } from '@nestjs/common';

import {
  ConversationsRepository,
  TrackerTaskRunsRepository,
  type TrackerTaskListRow,
  type TrackerTaskRunListRow,
} from '@overture-os/db';
import { QUESTION_TASK_TYPE } from '@overture-os/runtime';

import type { TaskReading } from './tracker-view';

/** Reads what the state of tasks is told by, and the last runs of activities. */
@Injectable()
export class TaskReader {
  constructor(
    private readonly runRows: TrackerTaskRunsRepository,
    private readonly conversations: ConversationsRepository,
  ) {}

  /** The tasks with their last runs and what goes on in the conversations of those without an answer. */
  async read(
    rows: readonly TrackerTaskListRow[],
    ownerId: string,
  ): Promise<TaskReading[]> {
    const runOf = await this.lastRuns(
      rows.map(({ task }) => task.id),
      ownerId,
    );

    const lastRuns = [...runOf.values()];

    const facts = await this.conversations.stateFacts(
      lastRuns.flatMap(({ run, conversationOpen }) =>
        conversationOpen &&
        run.conversationId !== null &&
        run.answerSeq === null
          ? [run.conversationId]
          : [],
      ),
      QUESTION_TASK_TYPE,
    );

    const failures = await this.failuresOf(lastRuns);
    const factsOf = new Map(facts.map((row) => [row.rootId, row]));
    return rows.map((row) => {
      const lastRun = runOf.get(row.task.id);
      return {
        row,
        lastRun,
        facts: factsOf.get(lastRun?.run.conversationId ?? ''),
        failure: failures.get(lastRun?.run.id ?? '') ?? null,
      };
    });
  }

  /** The last run of each of the owner's tasks and activities by its id; one without runs is absent. */
  async lastRuns(
    ids: readonly string[],
    ownerId: string,
  ): Promise<ReadonlyMap<string, TrackerTaskRunListRow>> {
    const rows = await this.runRows.lastOf(ids, ownerId);
    return new Map(rows.map((row) => [row.run.taskId, row]));
  }

  /** Why the runs without an answer failed, but those in a conversation of a project closed to the owner. */
  failuresOf(
    rows: readonly TrackerTaskRunListRow[],
  ): Promise<Map<string, string>> {
    return this.conversations.runFailures(
      rows.flatMap(({ run, conversationTitle }) =>
        conversationTitle !== null && run.answerSeq === null ? [run.id] : [],
      ),
    );
  }
}
