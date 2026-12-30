import { Injectable } from '@nestjs/common';

import {
  documentPagePath,
  parsePath,
  schedulePath,
  subAgentPath,
  threadPath,
  trackerTaskPath,
  type ActivityLink,
  type PathTarget,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  DocumentsRepository,
  SchedulesRepository,
  TrackerTasksRepository,
} from '@overture-os/db';

import { documentNumber } from '../common/document-number';
import { isUuid } from '../common/is-uuid';
import { ItemAccess } from '../space/item-access';

/** What an entry of an activity may link to. */
type LinkTarget = Exclude<PathTarget, { kind: 'activity' }>;

const linkTargetOf = (path: string): LinkTarget | null => {
  const target = parsePath(path);
  return target?.kind === 'activity' ? null : target;
};

/** The records a link may name as the model writes it: an address, a number of a document or an id of a record. */
function candidatesOf(link: string): readonly LinkTarget[] {
  const target = linkTargetOf(link);
  if (target !== null) return [target];
  const number = documentNumber(link);
  if (number !== undefined) return [{ kind: 'document', id: number }];
  return isUuid(link)
    ? [
        { kind: 'chat', rootId: link },
        { kind: 'schedule', id: link },
        { kind: 'task', id: link },
      ]
    : [];
}

/** Finds the records the activities of a user link to among what he sees. */
@Injectable()
export class ActivityLinksService {
  constructor(
    private readonly conversations: ConversationsRepository,
    private readonly schedules: SchedulesRepository,
    private readonly trackerTasks: TrackerTasksRepository,
    private readonly documents: DocumentsRepository,
    private readonly access: ItemAccess,
  ) {}

  /**
   * The addresses of the records these links name, each once. A link to nothing the user sees, or to the assistant's
   * own conversation `assistantId`, is left out.
   */
  async addressesOf(
    links: readonly string[],
    { ownerId, assistantId }: { ownerId: string; assistantId: string },
  ): Promise<string[]> {
    const found = await Promise.all(
      links.flatMap(candidatesOf).map((target) => this.linkTo(target, ownerId)),
    );
    const addresses = found.flatMap((link) =>
      link.state === 'open' ? [link.href] : [],
    );
    return [...new Set(addresses)].filter(
      (address) => address !== threadPath(assistantId),
    );
  }

  /** The stored addresses as the user sees them now, by address. */
  async shown(
    addresses: readonly string[],
    ownerId: string,
  ): Promise<ReadonlyMap<string, ActivityLink>> {
    return new Map(
      await Promise.all(
        [...new Set(addresses)].map(
          async (address): Promise<[string, ActivityLink]> => {
            const target = linkTargetOf(address);
            if (target === null)
              throw new Error(`An activity links to no record: ${address}`);
            return [address, await this.linkTo(target, ownerId)];
          },
        ),
      ),
    );
  }

  private linkTo(target: LinkTarget, ownerId: string): Promise<ActivityLink> {
    switch (target.kind) {
      case 'chat':
        return this.conversation('chat', target.rootId, ownerId);
      case 'agent':
        return this.conversation('agent', target.agentId, ownerId);
      case 'task':
        return this.task(target.id, ownerId);
      case 'schedule':
        return this.schedule(target.id, ownerId);
      case 'document':
        return this.document(target.id, ownerId);
    }
  }

  /** The kind of a found one comes from its row: an id alone does not tell a conversation from an agent. */
  private async conversation(
    named: 'chat' | 'agent',
    id: string,
    ownerId: string,
  ): Promise<ActivityLink> {
    const row = await this.conversations.place(id, ownerId);
    if (row === undefined || row.isDeleted)
      return { state: 'deleted', kind: named };
    const kind = row.rootId === id ? 'chat' : 'agent';
    return row.isSeen
      ? {
          state: 'open',
          kind,
          title: row.title,
          href: kind === 'chat' ? threadPath(id) : subAgentPath(row.rootId, id),
        }
      : { state: 'unavailable', kind };
  }

  private async task(id: string, ownerId: string): Promise<ActivityLink> {
    const row = await this.trackerTasks.findOwned(id, ownerId);
    return row === undefined
      ? { state: 'deleted', kind: 'task' }
      : {
          state: 'open',
          kind: 'task',
          title: row.title,
          href: trackerTaskPath(row.id),
        };
  }

  private async schedule(id: string, ownerId: string): Promise<ActivityLink> {
    const row = await this.schedules.findOwned(id, ownerId);
    return row === undefined
      ? { state: 'deleted', kind: 'schedule' }
      : {
          state: 'open',
          kind: 'schedule',
          title: row.schedule.name,
          href: schedulePath(row.schedule.id),
        };
  }

  private async document(id: number, viewerId: string): Promise<ActivityLink> {
    const row = await this.documents.find(id);
    if (row === undefined) return { state: 'deleted', kind: 'document' };
    const level = await this.access.accessTo(viewerId, row, { documentId: id });
    return level === null
      ? { state: 'unavailable', kind: 'document' }
      : {
          state: 'open',
          kind: 'document',
          title: row.title,
          href: documentPagePath(id),
        };
  }
}
