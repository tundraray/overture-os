import { Injectable } from '@nestjs/common';

import {
  endsTurn,
  SendRefusalSchema,
  turnActivityIds,
  type ActivityFeedItem,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  IdentityUsersRepository,
  MessagesRepository,
  TrackerTaskRunsRepository,
  type TurnEntryRow,
} from '@overture-os/db';

import { ActivityLinksService } from './activity-links.service';

/** The entries of a conversation by turns; the last one may still go on. */
function turnsOf(entries: readonly TurnEntryRow[]): TurnEntryRow[][] {
  const turns: TurnEntryRow[][] = [];
  let turn: TurnEntryRow[] = [];

  for (const row of entries) {
    turn.push(row);

    if (endsTurn(row.entry)) {
      turns.push(turn);
      turn = [];
    }
  }

  return [...turns, turn];
}

/** A message the user wrote or the answer that ends a turn; the goal an activity sends at its time is neither. */
function isWords({ entry }: TurnEntryRow): boolean {
  switch (entry.kind) {
    case 'task':
    case 'user_message':
      return entry.content.trackerTaskId === undefined;
    case 'model_answer':
      return endsTurn(entry);
    default:
      return false;
  }
}

/** The numbers of the entries that hold the words of the turns about the activity. */
const wordsAbout = (
  activityId: string,
  entries: readonly TurnEntryRow[],
): number[] =>
  turnsOf(entries)
    .filter((turn) =>
      turnActivityIds(turn.map(({ entry }) => entry)).includes(activityId),
    )
    .flatMap((turn) => turn.filter(isWords).map(({ seq }) => seq));

/**
 * Puts the feed of an activity together at every read: its entries and runs, and the words of the turns about it from
 * the user's conversation with the assistant.
 */
@Injectable()
export class ActivityFeedService {
  constructor(
    private readonly activities: AssistantActivitiesRepository,
    private readonly links: ActivityLinksService,
    private readonly runs: TrackerTaskRunsRepository,
    private readonly messages: MessagesRepository,
    private readonly users: IdentityUsersRepository,
  ) {}

  /** The feed of the owner's activity, the oldest first. */
  async read(activityId: string, ownerId: string): Promise<ActivityFeedItem[]> {
    const [runs, words, entries] = await Promise.all([
      this.runItems(activityId, ownerId),
      this.wordItems(activityId, ownerId),
      this.entryItems(activityId, ownerId),
    ]);

    return [...runs, ...words, ...entries].toSorted(
      (a, b) => Date.parse(a.at) - Date.parse(b.at),
    );
  }

  private async runItems(
    activityId: string,
    ownerId: string,
  ): Promise<ActivityFeedItem[]> {
    const rows = await this.runs.all(activityId, ownerId);
    return rows.map(({ run }) => ({
      kind: 'run',
      id: run.id,
      at: run.createdAt.toISOString(),
      refusal: SendRefusalSchema.nullable().parse(run.refusal),
    }));
  }

  private async wordItems(
    activityId: string,
    ownerId: string,
  ): Promise<ActivityFeedItem[]> {
    const owner = await this.users.findById(ownerId);
    if (owner === undefined) throw new Error(`User ${ownerId} is missing`);

    const conversationId = owner.assistantThreadId;
    const entries = await this.messages.turnEntries(conversationId);

    const texts = await this.messages.textsOf(
      conversationId,
      wordsAbout(activityId, entries),
    );

    return texts.map(({ seq, kind, text, fileNames, createdAt }) => ({
      kind: 'message',
      seq,
      at: createdAt.toISOString(),
      author: kind === 'model_answer' ? 'assistant' : 'user',
      text,
      fileNames: [...fileNames],
    }));
  }

  private async entryItems(
    activityId: string,
    ownerId: string,
  ): Promise<ActivityFeedItem[]> {
    const rows = await this.activities.entries(activityId, ownerId);

    const shown = await this.links.shown(
      rows.flatMap(({ links }) => links),
      ownerId,
    );

    return rows.toReversed().map(({ id, text, status, links, createdAt }) => ({
      kind: 'entry',
      id,
      at: createdAt.toISOString(),
      text,
      status,
      links: links.flatMap((link) => shown.get(link) ?? []),
    }));
  }
}
