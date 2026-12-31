import { Inject, Injectable } from '@nestjs/common';

import {
  mentionedRootOf,
  type FileSummary,
  type Mention,
  type MentionRef,
  type ShownMentionRef,
} from '@overture-os/contracts';
import { ConversationsRepository, FilesRepository } from '@overture-os/db';

import type { UserMessageEntry } from './history';
import type { HistoryEntry } from './history-entries';

/** What a message refers to. */
interface MessageReferences {
  readonly files: readonly FileSummary[];
  readonly mentions: readonly Mention[];
}

const isMessage = (entry: HistoryEntry): entry is UserMessageEntry =>
  entry.kind === 'task' || entry.kind === 'user_message';

/**
 * The messages of a conversation as a person reads them now: a mention of a conversation whose project is closed to him,
 * or of its document, keeps only its kind, and the files that hold a snapshot hidden from him are left out. The stored
 * message does not change, so all of it returns with the access. Another person's conversation reads like a missing one:
 * the mention stays as it was sent. The agent reads the messages themselves.
 */
@Injectable()
export class ShownMessages {
  constructor(
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<
      ConversationsRepository,
      'closedRoots'
    >,
    @Inject(FilesRepository)
    private readonly fileRows: Pick<FilesRepository, 'hiddenSnapshots'>,
  ) {}

  /** The entries as `readerId` reads them. */
  async entries<Entry extends HistoryEntry>(
    readerId: string,
    entries: readonly Entry[],
  ): Promise<Entry[]> {
    const stored: readonly HistoryEntry[] = entries;

    const shown = await this.contents(
      readerId,
      stored.filter(isMessage).map((entry) => entry.content),
    );

    // A message's content keeps its shape; TypeScript cannot correlate it with the kind across the spread.
    return entries.map((entry) =>
      isMessage(entry)
        ? ({ ...entry, content: shown(entry.content) } as Entry)
        : entry,
    );
  }

  /** How `readerId` sees each of these messages. */
  async contents(
    readerId: string,
    messages: readonly MessageReferences[],
  ): Promise<<Message extends MessageReferences>(message: Message) => Message> {
    const isClosed = await this.closedMentions(
      readerId,
      messages.flatMap(({ mentions }) => mentions),
    );

    const fileIds = messages.flatMap(({ files }) => files.map(({ id }) => id));

    const hidden = new Set(
      fileIds.length === 0
        ? []
        : await this.fileRows.hiddenSnapshots(fileIds, readerId),
    );

    return (message) => ({
      ...message,
      files: message.files.filter((file) => !hidden.has(file.id)),
      mentions: message.mentions.map((mention) =>
        mention.kind !== 'task' && isClosed(mention)
          ? {
              kind: mention.kind,
              id: null,
              title: null,
              text: null,
              fileId: null,
            }
          : mention,
      ),
    });
  }

  /** How `readerId` sees each of these references, which carry no snapshots. */
  async refs(
    readerId: string,
    refs: readonly MentionRef[],
  ): Promise<(ref: MentionRef) => ShownMentionRef> {
    const isClosed = await this.closedMentions(readerId, refs);
    return (ref) =>
      ref.kind !== 'task' && isClosed(ref) ? { kind: ref.kind, id: null } : ref;
  }

  /** Which of these mentions lead to a conversation whose project is closed to `readerId`. */
  private async closedMentions(
    readerId: string,
    mentions: readonly ShownMentionRef[],
  ): Promise<(mention: ShownMentionRef) => boolean> {
    const rootIds = mentions.flatMap(
      (mention) => mentionedRootOf(mention) ?? [],
    );

    const closed = new Set(
      rootIds.length === 0
        ? []
        : await this.conversationRows.closedRoots(rootIds, readerId),
    );

    return (mention) => {
      const rootId = mentionedRootOf(mention);
      return rootId !== null && closed.has(rootId);
    };
  }
}
