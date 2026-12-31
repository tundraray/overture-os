import { Injectable } from '@nestjs/common';

import {
  ConversationsRepository,
  TrackerTaskRunsRepository,
  type TrackerTaskListRow,
  type TrackerTaskRunListRow,
} from '@overture-os/db';
import { QUESTION_TASK_TYPE } from '@overture-os/runtime';

import type { TaskReading } from './tracker-view';

/** Reads what the state of tasks is told by. */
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
    const lastRuns = await this.runRows.lastOf(
      rows.map(({ task }) => task.id),
      ownerId,
    );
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
    const runOf = new Map(lastRuns.map((row) => [row.run.taskId, row]));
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
