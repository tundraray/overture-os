import { Inject, Injectable } from '@nestjs/common';

import { ConversationFiles } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  FileSummarySchema,
  MEGABYTE,
  type FileSummary,
  type MessageContext,
  type Screen,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  DocumentsRepository,
} from '@overture-os/db';

import { ItemAccess, itemNotFound } from '../../space';
import { storedSnapshot } from '../mentions/stored-snapshot';

/** What the user had open as the message keeps it, and the file of a snapshot too long for the entry. */
export interface CheckedScreen {
  readonly screen: MessageContext['screen'];
  readonly files: readonly FileSummary[];
}

/**
 * What the user had open when he sent a message, checked for him at the moment of the send. It opens no transaction:
 * the send's joins its writes.
 */
@Injectable()
export class ScreensService {
  private readonly logger: Logger;

  constructor(
    private readonly access: ItemAccess,
    @Inject(DocumentsRepository)
    private readonly documents: DocumentsRepository,
    @Inject(AssistantActivitiesRepository)
    private readonly activities: AssistantActivitiesRepository,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.screens' });
  }

  /**
   * A document gives the snapshot of the version the user chose, a file its summary, an activity its title, no screen
   * the conversation alone. A document or file closed to him, an activity that is not his and a version the document
   * never had refuse the send as Space does; another version never takes the place of the chosen one.
   */
  async checked(
    ownerId: string,
    screen: Screen = { kind: 'thread' },
  ): Promise<CheckedScreen> {
    switch (screen.kind) {
      case 'thread':
        return { screen, files: [] };
      case 'document':
        return this.document(ownerId, screen);
      case 'file': {
        const { item } = await this.access.file(ownerId, screen.fileId, 'view');
        return {
          screen: { kind: 'file', file: FileSummarySchema.parse(item) },
          files: [],
        };
      }
      case 'activity':
        return this.activity(ownerId, screen);
    }
  }

  private async activity(
    ownerId: string,
    screen: Extract<Screen, { kind: 'activity' }>,
  ): Promise<CheckedScreen> {
    const { activityId } = screen;
    const row = await this.activities.findOwned(activityId, ownerId);

    this.logger.info('open activity', {
      ownerId,
      activityId,
      found: row !== undefined,
    });

    if (row === undefined) throw itemNotFound('document');

    return { screen: { ...screen, title: row.title }, files: [] };
  }

  /** The versions of a document are open to those who may edit it. */
  private async document(
    ownerId: string,
    screen: Extract<Screen, { kind: 'document' }>,
  ): Promise<CheckedScreen> {
    const { item } = await this.access.document(
      ownerId,
      String(screen.documentId),
      'edit',
    );

    const version = await this.documents.version(item.id, screen.version);
    if (version === undefined) throw itemNotFound('document');

    const { title } = item;
    const { text } = version;

    const file = await storedSnapshot(this.files, {
      ownerId,
      kind: 'document',
      title,
      text,
      maxFileBytes: (await this.files.maxFileMb()) * MEGABYTE,
      snapshotOf: { openDocument: true },
    });

    // The snapshot's text never goes to the log.
    this.logger.info('open document snapshot', {
      ownerId,
      documentId: screen.documentId,
      version: screen.version,
      length: text.length,
      fileId: file?.id ?? null,
    });

    return {
      screen: {
        ...screen,
        title,
        text: file === undefined ? text : null,
        fileId: file?.id ?? null,
      },
      files: file === undefined ? [] : [file],
    };
  }
}
