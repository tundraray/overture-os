import { randomUUID } from 'node:crypto';
import type { Logger } from '@overture-os/common';
import {
  AgentMessageKindSchema,
  CHAT_BUILTIN_KEY,
  CHAT_TASK_TYPE,
  type FileSummary,
  HistoryEventSchema,
  MAX_FILE_MB_MAX,
  toToolChoice,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  DocumentsRepository,
  FilesRepository,
  MessagesRepository,
  RuntimeTasksRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { Inbox, TaskControl, withTxRetry } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER, RECORD_LIBRARY } from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import { exceedsFileLimit } from '../files/file-rules';
import { interruptedResults } from '../session/call-records';
import { hasOpenDelegation, openCalls } from '../session/call-state';
import { signalConversation } from '../session/conversation-signal';
import {
  EXPORT_FORMAT,
  exportedEntries,
  ExportFileSchema,
  filesExceedExportLimit,
} from '../session/export-file';
import { type UserMessageEntry, History } from '../session/history';
import { attachedFiles, callIdOf } from '../session/history-entries';
import { ShownMessages } from '../session/shown-messages';
import {
  importedEntries,
  importedTitle,
  mentionedRootsByFile,
  parseImportFile,
  withNewFileIds,
  withNewReportDocuments,
} from '../session/import-file';
import {
  descriptionOf,
  type RootSession,
  Sessions,
  toRootSession,
} from '../session/sessions';
import type { RecordLibrary } from '../start/record-library';
import type { RunStart } from '../start/run-definition';
import { NotepadDocuments } from '../tools/notepad/notepad-documents';
import { AgentStarts } from './agent-starts';
import type {
  ForkBoundary,
  ForkRequest,
  ForkResult,
  ImportRequest,
  ImportResult,
} from './agent-sessions';
import {
  FIRST_COPIED_SEQ,
  FORKED_REASON,
  IMPORTED_REASON,
  inheritedThrough,
  readForkRefusal,
} from './fork-history';
import { asAgent } from './operation-support';

/** Entries of an import per insert: five values each, far below the 65 535 one statement can bind. */
const IMPORT_INSERT_CHUNK = 2000;

/** A fork's copy of its source's history. */
interface HistoryCopy {
  readonly sourceId: string;
  readonly targetId: string;
  /** The last inherited entry; the last one of the source, read in this transaction, when absent. */
  readonly throughSeq?: number;
  /** Copy the task list and `last_input_tokens` too. */
  readonly withTasks: boolean;
}

/** The end of an inherited history in a new root (root-from-history.md). */
interface InheritedTail {
  readonly targetId: string;
  /** The source conversation; absent for a history from an export file. */
  readonly forkedFromId?: string;
  /** The last inherited entry. */
  readonly throughSeq: number;
  /** What the model reads after the inherited history, in English. */
  readonly reason: string;
  /** The source's input size, when the fork keeps it. */
  readonly lastInputTokens?: number | null;
}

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
    tools: boundary.tools.map(toToolChoice),
    mentions: boundary.mentions.length,
    screen: boundary.screen.kind,
    snapshotFileIds: boundary.snapshotFiles.map((file) => file.id),
  };
}

/** An import's outcome for its log record: what it wrote, or why it refused. */
function importOutcomeFields(result: ImportResult) {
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
}

/**
 * The operations on a conversation as a whole — the owner's root session: its read, its last messages and open
 * delegation, its export, its title and deletion, its fork and the import of an export file. Its lists are read
 * from `ConversationsRepository` by the caller. The operations on an agent in it live in
 * `ViewOperations`, `ControlOperations` and `StartOperations`.
 */
@Injectable()
export class ConversationOperations {
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Sessions) private readonly sessions: Sessions,
    /** A fork copies the history; the export and the outline read it. */
    @Inject(History) private readonly history: History,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'listTree' | 'deleteTree'>,
    /** Makes the root of a fork and of an import. */
    @Inject(AgentStarts) private readonly starts: AgentStarts,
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
    private readonly sessionTaskRows: ConversationTasksRepository,
    /**
     * An import writes the documents and the files of its export file (history-organisation KD-6); each document
     * gets version 1 `created` by the loaded root (document-coediting, Risks).
     */
    @Inject(NotepadDocuments)
    private readonly documents: NotepadDocuments,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    /** An export gives a message's references as the owner sees them. */
    @Inject(ShownMessages) private readonly shownMessages: ShownMessages,
    /** A fork by an edit gets the edited message in the transaction that creates it (improvements Flow 3). */
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'enqueue'>,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    /** A fork reads the version of the source's session. */
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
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
   * transaction (live-feed design-server.md, KD-2); `undefined` as in `root`.
   */
  renameRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<RootSession | undefined> {
    return this.writeTitle(rootId, ownerId, () =>
      this.sessionRows.renameRoot(rootId, ownerId, title),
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
    return this.db.transaction(async () => {
      const titled = await this.sessionRows.titleRootIfEmpty(
        rootId,
        ownerId,
        title,
      );
      if (titled) await this.signalSummary(rootId, ownerId);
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
          await signalConversation(this.signals, {
            ownerId,
            event: {
              type: 'change',
              data: { threadId: rootId, kind: 'deleted' },
            },
          });
        },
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
   * and its title, in the source's project. The whole fork and the aside wait for a message, and the model is not called; a fork
   * by an edit gets the edited message in the same transaction and answers it. An edit of the first message copies
   * nothing: the edited text is the fork's `task` entry.
   */
  async fork(request: ForkRequest): Promise<ForkResult> {
    const { threadId, ownerId, boundary } = request;
    const startedAt = Date.now();
    const result = await this.forkOf(request);
    this.logger.info('agents.fork answered', {
      threadId,
      ownerId,
      boundary: boundaryFields(boundary),
      outcome: 'ok',
      ...(result.kind === 'forked'
        ? { forkId: result.threadId }
        : {
            refusal: result.kind === 'refused' ? result.reason : result.kind,
          }),
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  private async forkOf({
    threadId,
    ownerId,
    boundary,
  }: ForkRequest): Promise<ForkResult> {
    const reason = await readForkRefusal(this.tasks, threadId, ownerId);
    const inherited =
      boundary === undefined
        ? undefined
        : await this.inheritedThrough(threadId, boundary);
    if (inherited === null) return { kind: 'not_a_message' };
    const throughSeq = inherited?.throughSeq;
    const edit = boundary?.kind === 'edit' ? boundary : undefined;
    // The edit takes the files of the message it replaces; without text it needs some (conversation-files DC-3).
    // The snapshot files of its mentions and open document are not among them: the edit brings its own.
    const keptFiles = inherited?.files ?? [];
    if (edit !== undefined && edit.text === '' && keptFiles.length === 0)
      return { kind: 'empty_edit' };
    const editedFiles = [...keptFiles, ...(edit?.snapshotFiles ?? [])];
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
    const started = await this.starts.startRun(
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
          tools: edit.tools,
          schedule: null,
          files: editedFiles,
          mentions: edit.mentions,
          screen: edit.screen,
          installationId: edit.installationId,
        }
      : {
          ...first.content,
          screen: first.content.context?.screen,
          installationId: null,
        };
    const { agentId } = await this.starts.createAgent({
      task: {
        type: CHAT_TASK_TYPE,
        ownerId,
        ...(firstEdited ? {} : { waiting: true }),
      },
      start: {
        run: started.run,
        prompt: firstEntry.text,
        installationId: firstEntry.installationId,
        files: firstEntry.files,
        mentions: firstEntry.mentions,
        ...(firstEntry.screen === undefined
          ? {}
          : { screen: firstEntry.screen }),
        description: session.description,
        reasoning: turn.reasoning,
        tools: firstEntry.tools,
        ...(firstEntry.schedule === null
          ? {}
          : { schedule: firstEntry.schedule }),
        // An edited first message is sent now; a kept one keeps its time.
        ...(firstEdited || first.content.sentAt === null
          ? {}
          : { sentAt: first.content.sentAt }),
        ...(source.projectId === null ? {} : { projectId: source.projectId }),
      },
      after: async (forkId) => {
        if (firstEdited) {
          await this.sessionRows.update(forkId, {
            forkedFromId: threadId,
            forkedThroughSeq: 0,
            // Read through its `task` entry, seq 1: its last entry now (Data Model).
            seenThroughSeq: 1,
          });
        } else {
          await this.copyHistory({
            sourceId: threadId,
            targetId: forkId,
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
        // A title typed by hand stays protected in the fork.
        await this.sessionRows.update(forkId, {
          titleSetByHand: source.titleSetByHand,
        });
        if (edit !== undefined && !firstEdited)
          await this.inbox.enqueue({
            recipientId: forkId,
            ownerId,
            kind: AgentMessageKindSchema.enum.user_message,
            payload: {
              text: edit.text,
              tools: edit.tools,
              files: editedFiles,
              mentions: edit.mentions,
              context: {
                projectId: source.projectId,
                threadId: forkId,
                screen: edit.screen,
              },
              installationId: edit.installationId,
            },
            revive: true,
          });
      },
    });
    started.done(agentId, agentId);
    return { kind: 'forked', threadId: agentId };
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
  async importConversation(request: ImportRequest): Promise<ImportResult> {
    const startedAt = Date.now();
    const result = await this.imported(request);
    this.logger.info('agents.importConversation answered', {
      ownerId: request.ownerId,
      bytes: Buffer.byteLength(request.text, 'utf8'),
      outcome: 'ok',
      ...importOutcomeFields(result),
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  private async imported({
    ownerId,
    text,
    titleSuffix,
  }: ImportRequest): Promise<ImportResult> {
    const parsed = parseImportFile(text);
    if (parsed.kind === 'invalid') return parsed;
    const exported = parsed.file;
    const files = exported.files.map((file) => ({
      ...file,
      bytes: Buffer.from(file.data, 'base64'),
      newId: randomUUID(),
    }));
    const limitMb = await this.files.maxFileMb();
    const large = files.find((file) => exceedsFileLimit(file.bytes, limitMb));
    if (large !== undefined)
      return { kind: 'file_too_large', fileName: large.name, limitMb };
    const started = await this.starts.startRun(
      ownerId,
      { kind: 'builtin', builtinKey: CHAT_BUILTIN_KEY },
      { parentId: null, callerModel: null },
    );
    const fileIds = new Map(files.map((file) => [file.id, file.newId]));
    const mentionedRoots = mentionedRootsByFile(exported.entries);
    const [first, ...rest] = withNewFileIds(
      importedEntries(exported.entries),
      fileIds,
    );
    if (first?.kind !== 'task')
      throw new Error('An export file without its task entry first');
    const toolResults = withNewFileIds(exported.toolResults, fileIds);
    const task = first.content;
    const { agentId } = await this.starts.createAgent({
      task: { type: CHAT_TASK_TYPE, ownerId, waiting: true },
      start: {
        run: started.run,
        prompt: task.text,
        installationId: null,
        description: descriptionOf(task.text),
        files: task.files,
        mentions: task.mentions,
        tools: task.tools,
        ...(task.sentAt === null ? {} : { sentAt: task.sentAt }),
        firstEntryAt: new Date(first.createdAt),
      },
      after: async (rootId) => {
        for (const file of files)
          await this.files.importFile({
            id: file.newId,
            ownerId,
            addedBy: file.savedByAgent ? rootId : null,
            mentionedRootId: mentionedRoots.get(file.id) ?? null,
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
        await this.endInheritedHistory({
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
  }

  /**
   * Copies the source's history into a fork made in the open transaction, after the fork's `task` entry: entries
   * 2 … the boundary, the full results of their calls and, with `withTasks`, the task list and `last_input_tokens`;
   * then {@link endInheritedHistory}.
   */
  private async copyHistory(request: HistoryCopy): Promise<void> {
    const startedAt = Date.now();
    const { sourceId, targetId, withTasks } = request;
    const throughSeq =
      request.throughSeq ?? (await this.messageRows.lastSeq(sourceId));
    const entries = await this.messageRows.copy(
      sourceId,
      targetId,
      FIRST_COPIED_SEQ,
      throughSeq,
    );
    const results = await this.resultRows.copy(sourceId, targetId, throughSeq);
    const tasks = withTasks
      ? await this.sessionTaskRows.copy(sourceId, targetId)
      : 0;
    const { eventSeq, closedCalls } = await this.endInheritedHistory({
      targetId,
      forkedFromId: sourceId,
      throughSeq,
      reason: FORKED_REASON,
      ...(withTasks
        ? {
            lastInputTokens: (await this.sessionRows.find(sourceId))
              ?.lastInputTokens,
          }
        : {}),
    });
    this.logger.info('history copied', {
      sourceId,
      targetId,
      throughSeq,
      entries,
      results,
      tasks,
      closedCalls,
      eventSeq,
      durationMs: Date.now() - startedAt,
    });
  }

  /**
   * Ends an inherited history written into a new root in the open transaction, for a fork and an import alike: the
   * open calls closed «interrupted» or «unknown», the `forked` event with its reason and the fork's columns —
   * through the last inherited entry, read through the event. Returns the seq of the event and the number of calls
   * closed.
   */
  private async endInheritedHistory({
    targetId,
    forkedFromId,
    throughSeq,
    reason,
    lastInputTokens,
  }: InheritedTail): Promise<{ eventSeq: number; closedCalls: number }> {
    const closing = interruptedResults(
      openCalls(await this.history.visible(targetId)),
      new Date(),
    );
    const appended = await this.history.append(targetId, [
      ...closing,
      {
        kind: 'event',
        content: { event: HistoryEventSchema.enum.forked, reason, model: null },
      },
    ]);
    const eventSeq = appended.at(-1)!.seq;
    // The fork starts read through its last entry.
    await this.sessionRows.update(targetId, {
      forkedFromId,
      forkedThroughSeq: throughSeq,
      seenThroughSeq: eventSeq,
      lastInputTokens,
    });
    return { eventSeq, closedCalls: closing.length };
  }

  /**
   * The last entry the fork inherits by its boundary, read from the source root's history, and the files of the
   * message at the boundary but those of the snapshots of its mentions and open document; `null` when it names no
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
    return { throughSeq, files: attachedFiles(entry.content) };
  }
}

/** The bytes of a listed file; the list and the bytes are read for the same owner, so a gap is a broken read. */
function bytesOfFile(bytes: ReadonlyMap<string, Buffer>, id: string): Buffer {
  const found = bytes.get(id);
  if (found === undefined) throw new Error(`file ${id} has no bytes`);
  return found;
}
