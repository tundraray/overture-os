import { randomUUID } from 'node:crypto';
import type { Logger } from '@overture-os/common';
import {
  AgentMessageKindSchema,
  CHAT_BUILTIN_KEY,
  CHAT_TASK_TYPE,
  type FileSummary,
  THREAD_TITLE_MAX_LENGTH,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  MessagesRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { Inbox, isFinished, TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import type { AccessAudit, AccessGate } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { AgentsError } from '../errors';
import { ConversationFiles } from '../files/conversation-files';
import { exceedsFileLimit } from '../files/file-rules';
import { AgentsProviders } from '../model/providers/provider-registry';
import type { RecordLibrary } from '../start/record-library';
import {
  auditStartRefusal,
  resolveStart,
  type StartSource,
} from '../start/resolve-start';
import type { RunStart } from '../start/run-definition';
import { History } from '../session/history';
import { callIdOf } from '../session/history-entries';
import { NotepadDocuments } from '../tools/notepad/notepad-documents';
import {
  importedEntries,
  importedTitle,
  parseImportFile,
  withNewFileIds,
  withNewReportDocuments,
} from '../session/import-file';
import {
  type AgentTaskInput,
  rootDescription,
  type Session,
  Sessions,
  type SessionStart,
} from '../session/sessions';
import { childTypeOf, logStart } from '../tools/agents/start-child';
import { inTrainingTree } from '../training/training-tree';
import type {
  AgentRef,
  ForkBoundary,
  ForkRequest,
  ForkResult,
  ImportRequest,
  ImportResult,
  StartRequest,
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
  agentNotFound,
  agentTask,
  asAgent,
  createAgent,
  createLogged,
} from './operation-support';

/** Entries of an import per insert: five values each, far below the 65 535 one statement can bind. */
const IMPORT_INSERT_CHUNK = 2000;

/**
 * Where a restart takes its version (data-model design-agents.md): an
 * agent or a root starts anew on the active version of the same agent, as the owner sees it now, under the
 * restarted conversation's name; a subagent and a forked child restart on the version, name and model of the
 * restarted conversation. A forked root starts anew like any root.
 */
function restartSource(run: RunStart, session: Session): StartSource {
  if (
    run.subagent !== null ||
    (session.parentId !== null && session.forkedThroughSeq !== null)
  ) {
    return { kind: 'restart', run };
  }
  return {
    kind: 'record',
    recordId: run.version.agentId,
    expected: run.version.kind,
    name: run.name,
  };
}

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
 * The operations that make an agent: the start of a conversation's root, the restart of a finished agent, the fork
 * of a conversation and the import of an export file.
 */
@Injectable()
export class StartOperations {
  private readonly logger: Logger;
  private readonly logged: ReturnType<typeof createLogged>;
  private readonly creation: AgentCreationDeps;
  private readonly copying: CopyHistoryDeps;

  constructor(
    @Inject(Db) db: Db,
    @Inject(Sessions) private readonly sessions: Sessions,
    /** A restart repeats the assignment of the restarted session's `task` entry (KD-6); a fork copies the history. */
    @Inject(History) private readonly history: History,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'create' | 'get' | 'listTree'>,
    @Inject(ConversationsRepository)
    private readonly sessionRows: ConversationsRepository,
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    @Inject(ToolResultsRepository)
    private readonly toolResultRows: ToolResultsRepository,
    /**
     * An import writes the documents and the files of its export file (history-organisation KD-6); each document
     * gets version 1 `created` by the loaded root (document-coediting, Risks).
     */
    @Inject(NotepadDocuments)
    private readonly documents: NotepadDocuments,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(ConversationTasksRepository)
    sessionTaskRows: ConversationTasksRepository,
    /** A fork by an edit gets the edited message in the transaction that creates it (improvements Flow 3). */
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'enqueue'>,
    /** `resolveStart` asks it for the agent of a start or a restart; a restart reads the restarted version. */
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) private readonly access: AccessGate,
    /** `resolveStart` asks it whether the model of a start has a ready provider (model-providers KD-2). */
    @Inject(AgentsProviders)
    private readonly providers: Pick<AgentsProviders, 'connection'>,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
    this.logged = createLogged(this.logger);
    this.creation = { db, tasks, sessions };
    this.copying = {
      history,
      messageRows,
      toolResultRows,
      sessionTaskRows,
      sessionRows,
      logger: this.logger,
    };
  }

  /**
   * Starts a conversation's root — a chat, on the employee's choice of model and level when the first message
   * carries one (turn-context KD-2). A schedule's start carries its mark, which goes to the root's `task`
   * entry, and the title, written in the transaction that creates the root (schedules KD-5, KD-6). A tracker
   * delegation's start puts its mark into the root's task input (task-tracker KD-4).
   */
  start({
    agentId,
    ownerId,
    prompt,
    description,
    record,
    schedule,
    plan,
    files,
    mentions,
    title,
    trackerTask,
    choice,
  }: StartRequest): Promise<{ agentId: string }> {
    return this.logged(
      'start',
      {
        agentId: agentId ?? null,
        ownerId,
        recordId: record?.id ?? null,
        scheduleId: schedule?.scheduleId ?? null,
        trackerTask: trackerTask ?? false,
        chosenModel: choice?.model ?? null,
        reasoning: choice?.reasoning ?? null,
        plan: plan ?? false,
        fileIds: files?.map((file) => file.id) ?? [],
        mentions: mentions?.length ?? 0,
      },
      async () => {
        const started = await this.startRun(
          ownerId,
          {
            kind: 'builtin',
            builtinKey: CHAT_BUILTIN_KEY,
            ...(choice === undefined ? {} : { model: choice.model }),
          },
          { parentId: null, callerModel: null },
        );
        const created = await this.createRoot(
          ownerId,
          {
            run: started.run,
            prompt,
            description,
            ...(choice === undefined ? {} : { reasoning: choice.reasoning }),
            ...(record === undefined ? {} : { record }),
            ...(schedule === undefined ? {} : { schedule }),
            ...(plan === undefined ? {} : { plan }),
            ...(files === undefined ? {} : { files }),
            ...(mentions === undefined ? {} : { mentions }),
          },
          {
            ...(agentId === undefined ? {} : { agentId }),
            ...(trackerTask === undefined ? {} : { input: { trackerTask } }),
            ...(title === undefined
              ? {}
              : {
                  after: async (rootId: string) => {
                    await this.sessionRows.titleRootIfEmpty(
                      rootId,
                      ownerId,
                      title.slice(0, THREAD_TITLE_MAX_LENGTH),
                    );
                  },
                }),
          },
        );
        started.done(created.agentId, created.agentId);
        return created;
      },
      ({ agentId }) => ({ agentId }),
    );
  }

  restart({ agentId, ownerId }: AgentRef): Promise<{ agentId: string }> {
    return this.logged(
      'restart',
      { agentId, ownerId },
      async () => {
        const task = await agentTask(this.tasks, agentId, ownerId);
        // A training tree is not resumed (self-learning design-training.md KD-3, place 5).
        if (await inTrainingTree(this.tasks, task))
          throw agentNotFound(agentId);
        if (!isFinished(task.status)) {
          throw new AgentsError(
            'NOT_FINISHED',
            `Agent ${agentId} is ${task.status}, not finished`,
          );
        }
        const session = await this.sessions.get(agentId);
        if (session === undefined)
          throw new Error(`Finished agent ${agentId} has no session`);
        const restarted: RunStart = {
          version: await this.library.version(session.versionId),
          name: session.name,
          subagent: session.origin.subagent,
          model: session.model,
        };
        // AC-09.2: the same assignment and parent; the version by the start table, the model by the chain
        // with the same parent (KD-3). The history starts anew, and a restarted fork does not inherit its parent's.
        const started = await this.startRun(
          ownerId,
          restartSource(restarted, session),
          {
            parentId: task.parentId,
            callerModel: await this.parentModel(task.parentId),
          },
        );
        // A restarted child keeps the call that started the agent it replaces; its task keeps its files (DC-12)
        // and its mentions with their snapshots (composer-context Invariant 3).
        const assignment = await this.history.task(agentId);
        const restartStart: SessionStart = {
          run: started.run,
          description: session.description,
          prompt: assignment.text,
          files: assignment.files,
          mentions: assignment.mentions,
          ...(session.startCallId === null
            ? {}
            : { startCallId: session.startCallId }),
        };
        const created =
          task.parentId === null
            ? await this.createRoot(ownerId, restartStart)
            : await this.createChild(ownerId, task.parentId, restartStart);
        started.done(created.agentId, task.rootId);
        return created;
      },
      (restarted) => ({ restartedAs: restarted.agentId }),
    );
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
        const started = await this.startRun(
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
              await this.sessionRows.update(forkId, {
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
        const started = await this.startRun(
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
              await this.toolResultRows.insert({ taskId: rootId, ...result });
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

  /** The model of the parent's conversation, the second link of the chain (KD-3); `null` for a root. */
  private async parentModel(parentId: string | null): Promise<string | null> {
    if (parentId === null) return null;
    const parent = await this.sessions.get(parentId);
    if (parent === undefined)
      throw new Error(`Parent agent ${parentId} has no session`);
    return parent.model;
  }

  /**
   * The version, name and model of a start by `resolveStart` on behalf of the owner (KD-2), and the log of the
   * start once its agent exists; a refusal is logged and is `START_REFUSED` with its reason and model, and no
   * agent is made. Only a refusal of the access gate writes an `access_denied` record.
   */
  private async startRun(
    ownerId: string,
    source: StartSource,
    place: {
      readonly parentId: string | null;
      readonly callerModel: string | null;
    },
  ): Promise<{
    run: RunStart;
    done: (agentId: string, rootId: string) => void;
  }> {
    const startedAt = Date.now();
    const { parentId, callerModel } = place;
    const resolution = await resolveStart(
      { ownerId, source, callerModel },
      { library: this.library, access: this.access, providers: this.providers },
    );
    const entry = {
      ownerId,
      parentId,
      source: source.kind,
      resolution,
      startedAt,
    };
    if (resolution.kind === 'refused') {
      await auditStartRefusal(this.audit, resolution);
      logStart(this.logger, {
        ...entry,
        rootId: null,
        agentId: null,
        refusal: resolution.reason,
      });
      throw new AgentsError(
        'START_REFUSED',
        `A start from source ${source.kind} is refused: ${resolution.reason}`,
        {
          refusal: { reason: resolution.reason, model: resolution.model },
        },
      );
    }
    return {
      run: resolution.run,
      done: (agentId, rootId) =>
        logStart(this.logger, { ...entry, rootId, agentId, refusal: null }),
    };
  }

  /**
   * Creates a root — a chat: of two starts with one `agentId` the second waits for the first and is `TASK_EXISTS`;
   * `after` writes in the same transaction.
   */
  private createRoot(
    ownerId: string,
    start: SessionStart,
    options: {
      readonly agentId?: string;
      readonly input?: AgentTaskInput;
      readonly after?: (rootId: string) => Promise<void>;
    } = {},
  ): Promise<{ agentId: string }> {
    const { agentId, input, after } = options;
    return createAgent(this.creation, {
      task: {
        type: CHAT_TASK_TYPE,
        ownerId,
        ...(agentId === undefined ? {} : { taskId: agentId }),
      },
      start,
      ...(input === undefined ? {} : { input }),
      ...(after === undefined ? {} : { after }),
    });
  }

  /** Creates an agent of its run's type in the place of a finished one under its parent. */
  private createChild(
    ownerId: string,
    parentId: string,
    start: SessionStart,
  ): Promise<{ agentId: string }> {
    return asAgent(
      createAgent(this.creation, {
        task: { type: childTypeOf(start.run), ownerId, parentId },
        start,
      }),
    );
  }
}
