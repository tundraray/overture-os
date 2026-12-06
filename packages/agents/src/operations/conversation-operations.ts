import { randomUUID } from 'node:crypto';
import type { Logger } from '@overture-os/common';
import {
  AgentMessageKindSchema,
  CHAT_BUILTIN_KEY,
  CHAT_TASK_TYPE,
  type FileSummary,
  MAX_FILE_MB_MAX,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  DocumentsRepository,
  FilesRepository,
  MessagesRepository,
  type OutlineEntryRow,
  RuntimeTasksRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { Inbox, TaskControl, withTxRetry } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import type { AccessAudit, AccessGate } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import { exceedsFileLimit } from '../files/file-rules';
import { AgentsProviders } from '../model/providers/provider-registry';
import { hasOpenDelegation } from '../session/call-state';
import { signalConversation } from '../session/conversation-signal';
import {
  EXPORT_FORMAT,
  ExportFileSchema,
  filesExceedExportLimit,
} from '../session/export-file';
import { type EmployeeMessageEntry, History } from '../session/history';
import { callIdOf } from '../session/history-entries';
import {
  importedEntries,
  importedTitle,
  parseImportFile,
  withNewFileIds,
  withNewReportDocuments,
} from '../session/import-file';
import {
  rootDescription,
  type RootSession,
  Sessions,
  toRootSession,
} from '../session/sessions';
import type { RecordLibrary } from '../start/record-library';
import type { RunStart } from '../start/run-definition';
import { NotepadDocuments } from '../tools/notepad/notepad-documents';
import type {
  ForkBoundary,
  ForkRequest,
  ForkResult,
  ImportRequest,
  ImportResult,
  RootsRequest,
} from './agent-sessions';
import {
  copyHistory,
  type CopyHistoryDeps,
  endInheritedHistory,
  IMPORTED_REASON,
  inheritedThrough,
  readForkRefusal,
} from './fork-history';
import {
  type AgentCreationDeps,
  asAgent,
  createAgent,
  OPERATION_LOG,
  startRun,
  type StartRunDeps,
} from './operation-support';
import { createLogged } from '../logged-run';

/** Entries of an import per insert: five values each, far below the 65 535 one statement can bind. */
const IMPORT_INSERT_CHUNK = 2000;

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

/** A fork's boundary for its log record: never the edited text. */
function boundaryFields(boundary: ForkBoundary | undefined) {
  if (boundary === undefined) return null;
  if (boundary.kind === 'through') return boundary;
  return {
    kind: boundary.kind,
    seq: boundary.seq,
    recordId: boundary.record?.id ?? null,
    mentions: boundary.mentions.length,
    mentionFileIds: boundary.mentionFiles.map((file) => file.id),
  };
}

/**
 * The operations on a conversation as a whole — the owner's root session: its lists and reads, its export, its
 * place, title and deletion, its fork and the import of an export file. The operations on an agent in it live in
 * `ViewOperations`, `ControlOperations` and `StartOperations`.
 */
@Injectable()
export class ConversationOperations {
  private readonly logger: Logger;
  private readonly logged: ReturnType<typeof createLogged>;
  private readonly creation: AgentCreationDeps;
  private readonly copying: CopyHistoryDeps;
  private readonly starting: StartRunDeps;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Sessions) private readonly sessions: Sessions,
    /** A fork copies the history; the export and the outline read it. */
    @Inject(History) private readonly history: History,
    @Inject(TaskControl)
    private readonly tasks: Pick<
      TaskControl,
      'create' | 'listTree' | 'deleteTree'
    >,
    @Inject(ConversationsRepository)
    private readonly sessionRows: ConversationsRepository,
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    @Inject(ToolResultsRepository)
    private readonly resultRows: ToolResultsRepository,
    @Inject(DocumentsRepository)
    private readonly documentRows: DocumentsRepository,
    @Inject(FilesRepository) private readonly fileRows: FilesRepository,
    @Inject(ConversationTasksRepository)
    sessionTaskRows: ConversationTasksRepository,
    /**
     * An import writes the documents and the files of its export file (history-organisation KD-6); each document
     * gets version 1 `created` by the loaded root (document-coediting, Risks).
     */
    @Inject(NotepadDocuments)
    private readonly documents: NotepadDocuments,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    /** A fork by an edit gets the edited message in the transaction that creates it (improvements Flow 3). */
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'enqueue'>,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    /** A fork reads the version of the source's session; `resolveStart` asks it for the agent of a start. */
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(AgentsProviders) providers: Pick<AgentsProviders, 'connection'>,
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
    this.logged = createLogged(this.logger, OPERATION_LOG);
    this.creation = { db, tasks, sessions };
    this.copying = {
      history,
      messageRows,
      toolResultRows: resultRows,
      sessionTaskRows,
      sessions,
      logger: this.logger,
    };
    this.starting = {
      library: this.library,
      access,
      providers,
      audit,
      logger: this.logger,
    };
  }

  /**
   * The owner's root session — the conversation the employee sees; `undefined` for a missing one,
   * another owner's and a session that is not a root.
   */
  root(rootId: string, ownerId: string): Promise<RootSession | undefined> {
    return this.logged(
      'root',
      { rootId, ownerId },
      async () => {
        const row = await this.sessionRows.root(rootId, ownerId);
        return row === undefined ? undefined : toRootSession(row);
      },
      (found) => ({ found: found !== undefined }),
    );
  }

  /** The owner of a root session, whoever it is: for a signal of a tree that carries no owner. */
  rootOwner(rootId: string): Promise<string | undefined> {
    return this.logged(
      'rootOwner',
      { rootId },
      () => this.sessionRows.rootOwner(rootId),
      (ownerId) => ({ ownerId: ownerId ?? null }),
      // The live hub asks on every runtime event of every running agent.
      'debug',
    );
  }

  /** The owner's root sessions, last changed first (`updatedAt` DESC, then `rootId` DESC). */
  roots({
    ownerId,
    after,
    limit,
    titleFragment,
  }: RootsRequest): Promise<RootSession[]> {
    return this.logged(
      'roots',
      {
        ownerId,
        afterRootId: after?.rootId ?? null,
        limit: limit ?? null,
        // The fragment's text never goes to the log (composer-context, Security Considerations).
        titleFragmentLength: titleFragment?.length ?? null,
      },
      async () => {
        const rows = await this.sessionRows.roots(ownerId, {
          ...(after === undefined ? {} : { after }),
          ...(limit === undefined ? {} : { limit }),
          ...(titleFragment === undefined ? {} : { titleFragment }),
        });
        return rows.map(toRootSession);
      },
      (found) => ({ roots: found.length }),
    );
  }

  /**
   * A page of the dates groups of the owner's list (history-organisation KD-3): {@link roots} without the pinned,
   * sectioned and archived conversations.
   */
  datePage({
    ownerId,
    after,
    limit,
  }: Omit<RootsRequest, 'titleFragment'>): Promise<RootSession[]> {
    return this.logged(
      'datePage',
      { ownerId, afterRootId: after?.rootId ?? null, limit: limit ?? null },
      async () => {
        const rows = await this.sessionRows.datePage(ownerId, {
          ...(after === undefined ? {} : { after }),
          ...(limit === undefined ? {} : { limit }),
        });
        return rows.map(toRootSession);
      },
      (found) => ({ roots: found.length }),
    );
  }

  /** A page of the owner's archive (history-organisation KD-3): the archived conversations, last archived first. */
  archivePage({
    ownerId,
    after,
    limit,
  }: Omit<RootsRequest, 'titleFragment'>): Promise<RootSession[]> {
    return this.logged(
      'archivePage',
      { ownerId, afterRootId: after?.rootId ?? null, limit: limit ?? null },
      async () => {
        const rows = await this.sessionRows.archivePage(ownerId, {
          ...(after === undefined ? {} : { after }),
          ...(limit === undefined ? {} : { limit }),
        });
        return rows.map(toRootSession);
      },
      (found) => ({ roots: found.length }),
    );
  }

  /**
   * The owner's pinned and sectioned conversations outside the archive: the pinned first, last pinned first, then the
   * sectioned, last changed first.
   */
  placedRoots(ownerId: string): Promise<RootSession[]> {
    return this.logged(
      'placedRoots',
      { ownerId },
      async () =>
        (await this.sessionRows.placedRoots(ownerId)).map(toRootSession),
      (found) => ({ roots: found.length }),
    );
  }

  /**
   * The outline entries of a root the caller has already checked as the owner's (history-organisation KD-7): its
   * employee messages and the main agent's answers with text or without calls, by `seq`.
   */
  outline(rootId: string): Promise<OutlineEntryRow[]> {
    return this.logged(
      'outline',
      { rootId },
      () => this.messageRows.outline(rootId),
      (rows) => ({ rows: rows.length }),
    );
  }

  /**
   * Whether a root the caller has already checked as the owner's has a sent `task` call still open: its history
   * cannot be compacted then (context-compaction KD-10).
   */
  openDelegation(rootId: string): Promise<boolean> {
    return this.logged(
      'openDelegation',
      { rootId },
      async () => hasOpenDelegation(await this.history.visible(rootId)),
      (open) => ({ open }),
    );
  }

  /**
   * The last `limit` employee messages of a root the caller has already checked as the owner's — `task` and
   * `user_message` entries, those a schedule or the tracker sent included — oldest first (read-marks KD-5).
   */
  lastMessages(rootId: string, limit: number): Promise<EmployeeMessageEntry[]> {
    return this.logged(
      'lastMessages',
      { rootId, limit },
      () => this.history.lastMessages(rootId, limit),
      (found) => ({ messages: found.length }),
    );
  }

  /**
   * The export file of a root the caller has already checked as the owner's (history-organisation KD-5, Flow 3): the
   * committed entries of the root, the full results of its calls, the documents and the files of the tree. Nothing
   * waits for the agent. The files' base64 is measured before their bytes are read, the finished text once more.
   */
  exportFile(root: RootSession): Promise<ConversationExport> {
    const { rootId, ownerId } = root;
    return this.logged(
      'exportFile',
      { rootId, ownerId },
      () => this.buildExport(root),
      (result) =>
        result.kind === 'file'
          ? {
              bytes: Buffer.byteLength(result.text, 'utf8'),
              entries: result.entries,
              documents: result.documents,
              files: result.files,
            }
          : { limitMb: result.limitMb },
    );
  }

  private async buildExport(root: RootSession): Promise<ConversationExport> {
    const { rootId, ownerId } = root;
    const files = await this.fileRows.listInTree(rootId, ownerId);
    if (filesExceedExportLimit(files.map((file) => file.size))) return tooLarge;
    const entries = await this.messageRows.stored(rootId);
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
      entries: entries.map((entry) => ({
        ...entry,
        createdAt: entry.createdAt.toISOString(),
      })),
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

  /** The owner's live forks of the conversation, newest first. */
  forks(rootId: string, ownerId: string): Promise<RootSession[]> {
    return this.logged(
      'forks',
      { rootId, ownerId },
      async () =>
        (await this.sessionRows.forks(rootId, ownerId)).map(toRootSession),
      (found) => ({ forks: found.length }),
    );
  }

  /** Moves the owner's root session to the top of the list. */
  touchRoot(rootId: string, ownerId: string): Promise<void> {
    return this.logged('touchRoot', { rootId, ownerId }, () =>
      this.sessionRows.touchRoot(rootId, ownerId),
    );
  }

  /**
   * Sets the title by hand and moves the root session up, with the conversation's `summary` event in the same
   * transaction (live-feed design-server.md, KD-2); `undefined` as in `root`.
   */
  renameRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<RootSession | undefined> {
    return this.logged(
      'renameRoot',
      { rootId, ownerId },
      () =>
        this.writeTitle(rootId, ownerId, () =>
          this.sessionRows.renameRoot(rootId, ownerId, title),
        ),
      (renamed) => ({ found: renamed !== undefined }),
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
    return this.logged(
      'retitleRoot',
      { rootId, ownerId },
      () =>
        this.writeTitle(rootId, ownerId, () =>
          this.sessionRows.retitleRoot(rootId, ownerId, title),
        ),
      (retitled) => ({ written: retitled !== undefined }),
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
      await this.signalSummary(rootId, ownerId);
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
    return this.logged(
      'titleRootIfEmpty',
      { rootId, ownerId },
      () =>
        this.db.transaction(async () => {
          const written = await this.sessionRows.titleRootIfEmpty(
            rootId,
            ownerId,
            title,
          );
          if (written) await this.signalSummary(rootId, ownerId);
          return written;
        }),
      (written) => ({ written }),
    );
  }

  /**
   * Stops the conversation's tree and marks its runtime tasks deleted (`TaskControl.deleteTree`): the deletion mark
   * lives on the tasks only (KD-2), and from then on the conversation answers as a missing one everywhere. The rows
   * stay. The `deleted` event with the owner goes in the same transaction (live-feed design-server.md, Flow 2); the
   * transaction is opened here under `withTxRetry`, because `deleteTree` repeats nothing inside a caller's one.
   * `AGENT_NOT_FOUND` for a missing, another owner's or an already deleted root.
   */
  deleteRoot(rootId: string, ownerId: string): Promise<void> {
    return this.logged('deleteRoot', { rootId, ownerId }, () =>
      asAgent(
        withTxRetry(
          {
            db: this.db,
            logger: this.logger,
            operation: 'agents.deleteRoot',
            taskId: rootId,
          },
          async () => {
            await this.tasks.deleteTree(rootId, ownerId);
            await signalConversation(this.signals, {
              ownerId,
              event: {
                type: 'change',
                data: { threadId: rootId, kind: 'deleted' },
              },
            });
          },
        ),
      ),
    );
  }

  /** The conversation's list row changed (title or level): its `summary` event to the owner. */
  private signalSummary(rootId: string, ownerId: string): Promise<void> {
    return signalConversation(this.signals, {
      ownerId,
      event: { type: 'change', data: { threadId: rootId, kind: 'summary' } },
    });
  }

  /**
   * Forks the owner's conversation (create-and-test design-fork.md, Flow 1; improvements design-server.md, Flow 3):
   * a boundary that names no message it may end at, then the refusal by its tree (KD-4), then one transaction — a
   * `chat` root on the source root's start with the source's first entry, its history copied through the boundary
   * and its title (KD-2, KD-3). The whole fork and the aside wait for a message, and the model is not called; a fork
   * by an edit gets the edited message in the same transaction and answers it. An edit of the first message copies
   * nothing: the edited text is the fork's `task` entry.
   */
  fork({ threadId, ownerId, boundary }: ForkRequest): Promise<ForkResult> {
    return this.logged(
      'fork',
      { threadId, ownerId, boundary: boundaryFields(boundary) },
      async (): Promise<ForkResult> => {
        const reason = await readForkRefusal(this.tasks, threadId, ownerId);
        const inherited =
          boundary === undefined
            ? undefined
            : await this.inheritedThrough(threadId, boundary);
        if (inherited === null) return { kind: 'not_a_message' };
        const throughSeq = inherited?.throughSeq;
        const edit = boundary?.kind === 'edit' ? boundary : undefined;
        // The edit takes the files of the message it replaces; without text it needs some (conversation-files DC-3).
        // The snapshot files of its mentions are not among them: the edit brings its own (composer-context DC-4).
        const keptFiles = inherited?.files ?? [];
        if (edit !== undefined && edit.text === '' && keptFiles.length === 0)
          return { kind: 'empty_edit' };
        const editedFiles = [...keptFiles, ...(edit?.mentionFiles ?? [])];
        if (reason !== null) return { kind: 'refused', reason };
        const session = await this.sessions.get(threadId);
        const source = await this.sessionRows.root(threadId, ownerId);
        if (session === undefined || source === undefined)
          throw new Error(`Conversation ${threadId} has no root session`);
        // The fork runs where the source's next turn would: on its saved choice, else its own (turn-context AC-02.8).
        const turn = session.nextChoice ?? {
          model: session.model,
          reasoning: session.reasoning,
        };
        const run: RunStart = {
          version: await this.library.version(session.versionId),
          name: session.name,
          subagent: session.origin.subagent,
          model: turn.model,
        };
        const started = await startRun(
          this.starting,
          ownerId,
          { kind: 'restart', run },
          { parentId: null, callerModel: null },
        );
        const [first] = await this.history.through(threadId, 1);
        if (first?.kind !== 'task')
          throw new Error(`Conversation ${threadId} has no task entry first`);
        // An edit of the first message: the edited text is the fork's first entry, and the fork answers it.
        const firstEdited = edit !== undefined && throughSeq === 0;
        const firstEntry = firstEdited
          ? {
              text: edit.text,
              record: edit.record ?? null,
              schedule: null,
              files: editedFiles,
              mentions: edit.mentions,
            }
          : first.content;
        const { agentId } = await createAgent(this.creation, {
          task: {
            type: CHAT_TASK_TYPE,
            ownerId,
            ...(firstEdited ? {} : { waiting: true }),
          },
          start: {
            run: started.run,
            prompt: firstEntry.text,
            files: firstEntry.files,
            mentions: firstEntry.mentions,
            description: session.description,
            reasoning: turn.reasoning,
            ...(firstEntry.record === null
              ? {}
              : { record: firstEntry.record }),
            ...(firstEntry.schedule === null
              ? {}
              : { schedule: firstEntry.schedule }),
            ...(firstEdited || first.content.plan === undefined
              ? {}
              : { plan: first.content.plan }),
            // An edited first message is sent now; a kept one keeps its time.
            ...(firstEdited || first.content.sentAt === null
              ? {}
              : { sentAt: first.content.sentAt }),
          },
          after: async (forkId) => {
            if (firstEdited) {
              await this.sessions.forkMarked(forkId, {
                forkedFromId: threadId,
                forkedThroughSeq: 0,
                // Read through its `task` entry, seq 1: its last entry now (Data Model).
                seenThroughSeq: 1,
              });
            } else {
              await copyHistory(this.copying, {
                sourceId: threadId,
                targetId: forkId,
                forkedFromId: threadId,
                ...(throughSeq === undefined ? {} : { throughSeq }),
                // A fork through a message leaves out the task list and the input size of the source's end (KD-6).
                withTasks: boundary === undefined,
              });
            }
            await this.sessionRows.titleRootIfEmpty(
              forkId,
              ownerId,
              source.title ?? '',
            );
            await this.sessions.titleMarkCopied(forkId, source.titleSetByHand);
            if (edit !== undefined && !firstEdited)
              await this.inbox.enqueue({
                recipientId: forkId,
                ownerId,
                kind: AgentMessageKindSchema.enum.user_message,
                payload: {
                  text: edit.text,
                  ...(edit.record === undefined ? {} : { record: edit.record }),
                  files: editedFiles,
                  mentions: edit.mentions,
                },
                revive: true,
              });
          },
        });
        started.done(agentId, agentId);
        return { kind: 'forked', threadId: agentId };
      },
      (result) =>
        result.kind === 'forked'
          ? { forkId: result.threadId }
          : {
              refusal: result.kind === 'refused' ? result.reason : result.kind,
            },
    );
  }

  /**
   * Imports an export file into a new conversation of the owner (history-organisation KD-6, Flow 4): before the
   * transaction the strict parse, each file inside against the current limit of a conversation file and the main
   * chat's version and model, as a first message's (409 START_REFUSED); then one transaction — a `chat` root waiting
   * for a message with the file's first entry at its time, the files under new ids (kind by the bytes, an agent's
   * saved by the new root), the documents of the new root, entries 2…N with their `seq`, kind, call and time, the full
   * results and the tail of a fork with the import's reason. Every old file id in the entries and the results points
   * at its new row, a report's document at its new one. The model is not called; permissions, pending decisions,
   * schedules and tracker links are no entries and stay behind.
   */
  importConversation({
    ownerId,
    text,
    titleSuffix,
  }: ImportRequest): Promise<ImportResult> {
    return this.logged(
      'importConversation',
      { ownerId, bytes: Buffer.byteLength(text, 'utf8') },
      async (): Promise<ImportResult> => {
        const parsed = parseImportFile(text);
        if (parsed.kind === 'invalid') return parsed;
        const exported = parsed.file;
        const files = exported.files.map((file) => ({
          ...file,
          bytes: Buffer.from(file.data, 'base64'),
          newId: randomUUID(),
        }));
        const limitMb = await this.files.maxFileMb();
        const large = files.find((file) =>
          exceedsFileLimit(file.bytes, limitMb),
        );
        if (large !== undefined)
          return { kind: 'file_too_large', fileName: large.name, limitMb };
        const started = await startRun(
          this.starting,
          ownerId,
          { kind: 'builtin', builtinKey: CHAT_BUILTIN_KEY },
          { parentId: null, callerModel: null },
        );
        const fileIds = new Map(files.map((file) => [file.id, file.newId]));
        const [first, ...rest] = withNewFileIds(
          importedEntries(exported.entries),
          fileIds,
        );
        if (first?.kind !== 'task')
          throw new Error('An export file without its task entry first');
        const toolResults = withNewFileIds(exported.toolResults, fileIds);
        const task = first.content;
        const { agentId } = await createAgent(this.creation, {
          task: { type: CHAT_TASK_TYPE, ownerId, waiting: true },
          start: {
            run: started.run,
            prompt: task.text,
            description: rootDescription(task.text),
            files: task.files,
            mentions: task.mentions,
            ...(task.record === null ? {} : { record: task.record }),
            ...(task.sentAt === null ? {} : { sentAt: task.sentAt }),
            firstEntryAt: new Date(first.createdAt),
          },
          after: async (rootId) => {
            for (const file of files)
              await this.files.importFile({
                id: file.newId,
                ownerId,
                addedBy: file.savedByAgent ? rootId : null,
                name: file.name,
                bytes: file.bytes,
                declaredType: file.mediaType,
                createdAt: new Date(file.createdAt),
              });
            const documentIds = new Map<number, number>();
            for (const document of exported.documents) {
              const row = await this.documents.create({
                conversationId: rootId,
                authorId: rootId,
                title: document.title,
                description: document.description,
                text: document.text,
                report: document.report,
                at: {
                  createdAt: new Date(document.createdAt),
                  updatedAt: new Date(document.updatedAt),
                },
              });
              documentIds.set(document.id, row.id);
            }
            const entries = withNewReportDocuments(rest, documentIds);
            for (let at = 0; at < entries.length; at += IMPORT_INSERT_CHUNK)
              await this.messageRows.insert(
                entries.slice(at, at + IMPORT_INSERT_CHUNK).map((entry) => ({
                  conversationId: rootId,
                  seq: entry.seq,
                  kind: entry.kind,
                  content: entry.content,
                  callId: callIdOf(entry.content),
                  createdAt: new Date(entry.createdAt),
                })),
              );
            for (const result of toolResults)
              await this.resultRows.insert({ taskId: rootId, ...result });
            await endInheritedHistory(this.copying, {
              targetId: rootId,
              throughSeq: (rest.at(-1) ?? first).seq,
              reason: IMPORTED_REASON,
            });
            await this.sessionRows.titleRootIfEmpty(
              rootId,
              ownerId,
              importedTitle(exported.title, titleSuffix),
            );
          },
        });
        started.done(agentId, agentId);
        return {
          kind: 'imported',
          threadId: agentId,
          entries: exported.entries.length,
          documents: exported.documents.length,
          files: files.length,
        };
      },
      (result) => {
        switch (result.kind) {
          case 'imported':
            return {
              threadId: result.threadId,
              entries: result.entries,
              documents: result.documents,
              files: result.files,
            };
          case 'invalid':
            return { refusal: 'invalid', reason: result.reason };
          case 'file_too_large':
            return { refusal: 'file_too_large', limitMb: result.limitMb };
        }
      },
    );
  }

  /**
   * The last entry the fork inherits by its boundary, read from the source root's history, and the files of the
   * message at the boundary but those of its mentions' snapshots (composer-context DC-4); `null` when it names no
   * message.
   */
  private async inheritedThrough(
    threadId: string,
    boundary: ForkBoundary,
  ): Promise<{
    readonly throughSeq: number;
    readonly files: readonly FileSummary[];
  } | null> {
    const seq = boundary.kind === 'edit' ? boundary.seq : boundary.throughSeq;
    const last = (await this.history.through(threadId, seq)).at(-1);
    const entry = last?.seq === seq ? last : undefined;
    const throughSeq = inheritedThrough(entry, boundary);
    if (throughSeq === null) return null;
    const isMessage = entry?.kind === 'task' || entry?.kind === 'user_message';
    if (!isMessage) return { throughSeq, files: [] };
    const snapshotFiles = new Set(
      entry.content.mentions.map((mention) => mention.fileId),
    );
    return {
      throughSeq,
      files: entry.content.files.filter((file) => !snapshotFiles.has(file.id)),
    };
  }
}

/** The bytes of a listed file; the list and the bytes are read for the same owner, so a gap is a broken read. */
function bytesOfFile(bytes: ReadonlyMap<string, Buffer>, id: string): Buffer {
  const found = bytes.get(id);
  if (found === undefined) throw new Error(`file ${id} has no bytes`);
  return found;
}
