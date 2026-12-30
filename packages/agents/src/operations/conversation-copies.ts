import { randomUUID } from 'node:crypto';
import type { Logger } from '@overture-os/common';
import {
  AgentMessageKindSchema,
  CHAT_BUILTIN_KEY,
  CHAT_TASK_TYPE,
  type FileSummary,
  HistoryEventSchema,
  toToolChoice,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  ConversationTasksRepository,
  MessagesRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { Inbox, TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER, RECORD_LIBRARY } from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import { exceedsFileLimit } from '../files/file-rules';
import { interruptedResults } from '../session/call-records';
import { openCalls } from '../session/call-state';
import { History } from '../session/history';
import { attachedFiles, callIdOf } from '../session/history-entries';
import {
  importedEntries,
  importedTitle,
  mentionedRootsByFile,
  parseImportFile,
  withNewFileIds,
  withNewReportDocuments,
} from '../session/import-file';
import { descriptionOf, Sessions } from '../session/sessions';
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

/** The end of an inherited history in a new root. */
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

/** Makes a new conversation from an existing history: the fork of a conversation and the import of an export file. */
@Injectable()
export class ConversationCopies {
  private readonly logger: Logger;

  constructor(
    @Inject(Sessions) private readonly sessions: Pick<Sessions, 'get'>,
    @Inject(History) private readonly history: History,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'listTree'>,
    /** Makes the root of a fork and of an import. */
    @Inject(AgentStarts) private readonly starts: AgentStarts,
    @Inject(ConversationsRepository)
    private readonly sessionRows: ConversationsRepository,
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    @Inject(ToolResultsRepository)
    private readonly resultRows: ToolResultsRepository,
    @Inject(ConversationTasksRepository)
    private readonly sessionTaskRows: ConversationTasksRepository,
    /** Each document of an import gets version 1 `created` by the loaded root. */
    @Inject(NotepadDocuments)
    private readonly documents: NotepadDocuments,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    /** A fork by an edit gets the edited message in the transaction that creates it. */
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'enqueue'>,
    /** A fork reads the version of the source's session. */
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
  }

  /**
   * Forks the owner's conversation:
   * a boundary that names no message it may end at, then the refusal by its tree, then one transaction — a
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
    // The edit takes the files of the message it replaces; without text it needs some.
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
    // The fork runs where the source's next turn would: on its saved choice, else its own.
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
            // A fork through a message leaves out the task list and the input size of the source's end.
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
   * Imports an export file into a new conversation of the owner: before the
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
