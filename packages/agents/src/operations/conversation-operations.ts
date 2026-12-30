import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import { MAX_FILE_MB_MAX } from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  DocumentsRepository,
  FilesRepository,
  NOW_MS,
  RuntimeTasksRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { TaskControl, withTxRetry } from '@overture-os/runtime';

import { AGENTS_LOGGER } from '../agents.tokens';
import { exceedsFileLimit } from '../files/file-rules';
import { hasOpenDelegation } from '../session/call-state';
import { signalChange } from '../session/conversation-signal';
import {
  EXPORT_FORMAT,
  exportedEntries,
  ExportFileSchema,
  filesExceedExportLimit,
} from '../session/export-file';
import { History, type UserMessageEntry } from '../session/history';
import { toRootSession, type RootSession } from '../session/sessions';
import { ShownMessages } from '../session/shown-messages';

import { asAgent } from './operation-support';

/**
 * The export of a conversation: the text of its export file with what the log counts, or the limit it would exceed
 * (history-organisation KD-5).
 */
export type ConversationExport =
  | {
      readonly kind: 'file';
      readonly text: string;
      readonly entries: number;
      readonly documents: number;
      readonly files: number;
    }
  | { readonly kind: 'too_large'; readonly limitMb: number };

const tooLarge: ConversationExport = {
  kind: 'too_large',
  limitMb: MAX_FILE_MB_MAX,
};

/**
 * The operations on a conversation as a whole — the owner's root session: its read, its last messages and open
 * delegation, its export, its title and deletion. Its lists are read from `ConversationsRepository` by the caller; a
 * new conversation from an existing history is made by `ConversationCopies`. The operations on an agent in it live
 * in `ViewOperations`, `ControlOperations` and `StartOperations`.
 */
@Injectable()
export class ConversationOperations {
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(History) private readonly history: History,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'deleteTree'>,
    @Inject(ConversationsRepository)
    private readonly sessionRows: ConversationsRepository,
    @Inject(ToolResultsRepository)
    private readonly resultRows: ToolResultsRepository,
    @Inject(DocumentsRepository)
    private readonly documentRows: DocumentsRepository,
    @Inject(FilesRepository) private readonly fileRows: FilesRepository,
    /** An export gives a message's references as the owner sees them. */
    @Inject(ShownMessages) private readonly shownMessages: ShownMessages,
    /** The sender of the conversation's own events (`signalChange`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
  }

  /**
   * The owner's root session — the conversation the user sees; `undefined` for a missing one,
   * another owner's and a session that is not a root.
   */
  async root(
    rootId: string,
    ownerId: string,
  ): Promise<RootSession | undefined> {
    const row = await this.sessionRows.root(rootId, ownerId);
    return row === undefined ? undefined : toRootSession(row);
  }

  /**
   * Whether a root the caller has already checked as the owner's has a sent `task` call still open: its history
   * cannot be compacted then (context-compaction KD-10).
   */
  async openDelegation(rootId: string): Promise<boolean> {
    return hasOpenDelegation(await this.history.visible(rootId));
  }

  /**
   * The last `limit` user messages of a root the caller has already checked as the owner's — `task` and
   * `user_message` entries, those a schedule or the tracker sent included — oldest first, as he sees
   * them now.
   */
  async lastMessages(
    { rootId, ownerId }: Pick<RootSession, 'rootId' | 'ownerId'>,
    limit: number,
  ): Promise<UserMessageEntry[]> {
    return this.shownMessages.entries(
      ownerId,
      await this.history.lastMessages(rootId, limit),
    );
  }

  /**
   * The export file of a root the caller has already checked as the owner's (history-organisation KD-5, Flow 3): the
   * committed entries of the root, the full results of its calls, the documents and the files of the tree. A message
   * goes without its context, its mentions and files as the owner sees them now. Nothing waits for the agent. The files' base64 is measured before their bytes are read, the finished text once more.
   */
  async exportFile(root: RootSession): Promise<ConversationExport> {
    const { rootId, ownerId } = root;
    const startedAt = Date.now();
    const result = await this.buildExport(root);
    this.logger.info('agents.exportFile answered', {
      rootId,
      ownerId,
      outcome: 'ok',
      ...(result.kind === 'file'
        ? {
            bytes: Buffer.byteLength(result.text, 'utf8'),
            entries: result.entries,
            documents: result.documents,
            files: result.files,
          }
        : { limitMb: result.limitMb }),
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  private async buildExport(root: RootSession): Promise<ConversationExport> {
    const { rootId, ownerId } = root;
    const files = await this.fileRows.shownInTree(rootId, ownerId);
    if (filesExceedExportLimit(files.map((file) => file.size))) return tooLarge;
    const entries = await this.shownMessages.entries(
      ownerId,
      await this.history.after(rootId, 0),
    );
    const toolResults = await this.resultRows.ofSession(rootId);
    const documents = await this.documentRows.fullInTree(rootId);
    const bytes = new Map(
      files.length === 0
        ? []
        : (
            await this.fileRows.bytesOf(
              files.map((file) => file.id),
              ownerId,
            )
          ).map((file) => [file.id, file.bytes]),
    );
    const exported = ExportFileSchema.parse({
      format: EXPORT_FORMAT,
      title: root.title === '' ? null : root.title,
      entries: exportedEntries(entries),
      toolResults,
      documents: documents.map((document) => ({
        ...document,
        createdAt: document.createdAt.toISOString(),
        updatedAt: document.updatedAt.toISOString(),
      })),
      files: files.map((file) => ({
        id: file.id,
        name: file.name,
        mediaType: file.mediaType,
        kind: file.kind,
        size: file.size,
        savedByAgent: file.addedBy !== null,
        createdAt: file.createdAt.toISOString(),
        data: bytesOfFile(bytes, file.id).toString('base64'),
      })),
    });
    const text = JSON.stringify(exported, null, 2);
    if (exceedsFileLimit(text, MAX_FILE_MB_MAX)) return tooLarge;
    return {
      kind: 'file',
      text,
      entries: exported.entries.length,
      documents: exported.documents.length,
      files: exported.files.length,
    };
  }

  /**
   * Sets the title by hand and moves the root session up, with the conversation's `summary` event in the same
   * transaction; `undefined` as in `root`.
   */
  renameRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<RootSession | undefined> {
    return this.writeTitle(rootId, ownerId, () =>
      this.sessionRows.updateRoot(rootId, ownerId, {
        title,
        titleSetByHand: true,
        updatedAt: NOW_MS,
      }),
    );
  }

  /**
   * Replaces the title with a generated one and moves the root session up, with `summary` in the same transaction
   * (read-marks KD-5); `undefined` as in `root`, and for a title the owner set by hand.
   */
  retitleRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<RootSession | undefined> {
    return this.writeTitle(rootId, ownerId, () =>
      this.sessionRows.retitleRoot(rootId, ownerId, title),
    );
  }

  /** One transaction: the title's write, then `summary` and the root as it is now; `undefined` when not written. */
  private writeTitle(
    rootId: string,
    ownerId: string,
    write: () => Promise<boolean>,
  ): Promise<RootSession | undefined> {
    return this.db.transaction(async () => {
      if (!(await write())) return undefined;
      await signalChange(this.signals, {
        ownerId,
        threadId: rootId,
        kind: 'summary',
      });
      const row = await this.sessionRows.root(rootId, ownerId);
      return row === undefined ? undefined : toRootSession(row);
    });
  }

  /** Writes a generated title only into an empty one, with `summary` only when it was written; `true` then. */
  titleRootIfEmpty(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<boolean> {
    return this.db.transaction(async () => {
      const titled = await this.sessionRows.titleRootIfEmpty(
        rootId,
        ownerId,
        title,
      );
      if (titled)
        await signalChange(this.signals, {
          ownerId,
          threadId: rootId,
          kind: 'summary',
        });
      return titled;
    });
  }

  /**
   * Stops the conversation's tree and marks its runtime tasks deleted (`TaskControl.deleteTree`): the deletion mark
   * lives on the tasks only (KD-2), and from then on the conversation answers as a missing one everywhere. The rows
   * stay. The `deleted` event with the owner goes in the same transaction (live-feed design-server.md, Flow 2); the
   * transaction is opened here under `withTxRetry`, because `deleteTree` repeats nothing inside a caller's one.
   * `AGENT_NOT_FOUND` for a missing, another owner's or an already deleted root.
   */
  async deleteRoot(rootId: string, ownerId: string): Promise<void> {
    await asAgent(
      withTxRetry(
        {
          db: this.db,
          logger: this.logger,
          operation: 'agents.deleteRoot',
          taskId: rootId,
        },
        async () => {
          await this.tasks.deleteTree(rootId, ownerId);
          await signalChange(this.signals, {
            ownerId,
            threadId: rootId,
            kind: 'deleted',
          });
        },
      ),
    );
  }
}

/** The bytes of a listed file; the list and the bytes are read for the same owner, so a gap is a broken read. */
function bytesOfFile(bytes: ReadonlyMap<string, Buffer>, id: string): Buffer {
  const found = bytes.get(id);
  if (found === undefined) throw new Error(`file ${id} has no bytes`);
  return found;
}
