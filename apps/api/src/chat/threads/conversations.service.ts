import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type AgentHistoryEntry,
  AgentsProviders,
  ConversationFiles,
  type ConversationExport,
  type EmployeeAccept,
  type EmployeeRead,
  type EmployeeReject,
  type EmployeeRevert,
  inRootLaunchSet,
  NotepadDocuments,
  rootDescription,
  type RootSession,
  signalConversation,
  ViewOperations,
  ConversationOperations,
  ControlOperations,
  StartOperations,
} from '@overture-os/agents';
import {
  type AgentNode,
  type ChipRecord,
  type ConversationView,
  type Document,
  type DocumentSummary,
  type DocumentVersion,
  type DocumentVersionSummary,
  DocumentVersionKindSchema,
  type DocumentVersionsView,
  type FileSummary,
  type ForkRequest,
  HISTORY_PAGE_SIZE,
  type HistoryEntry,
  type HistoryQuery,
  type InterruptResponse,
  type Mention,
  type MentionRef,
  mentionRefOf,
  isRetryable,
  type ModelChoice,
  type ReasoningLevel,
  recommendedReasoningLevel,
  type NotificationLevel,
  type AcceptProposalBody,
  type RevertDocumentBody,
  type SaveDocumentBody,
  type ScheduleMark,
  type SendThreadMessageRequest,
  type SendMessageResponse,
  type TestRunSummary,
  THREAD_PAGE_SIZE,
  type ThreadDocumentsView,
  type ThreadFilesResponse,
  type ThreadForksResponse,
  type ThreadListItem,
  type ThreadListResponse,
  type ThreadOutlineResponse,
  type ArchiveResponse,
  type ThreadPlaceRequest,
  type ThreadSummary,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  ConversationSectionsRepository,
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  DelayedMessagesRepository,
  DocumentsRepository,
  MessagesRepository,
  type RootPosition,
  type FileRow,
  RuntimeTasksRepository,
  SendKeysRepository,
  TrackerTasksRepository,
  type TrainingRow,
  TrainingsRepository,
} from '@overture-os/db';
import {
  Inbox,
  isFinished,
  QUESTION_TASK_TYPE,
  RuntimeError,
  type Task,
  TaskControl,
} from '@overture-os/runtime';
import { AccessService } from '../../access/access.service';
import { apiError } from '../../common/api-error';
import { isUuid } from '../../common/is-uuid';
import { libraryError } from '../../library/library.errors';
import { LibraryService } from '../../library/library.service';
import { chatStatus, conversationState, isCompactable } from './chat-status';
import {
  exportTooLarge,
  forkRefused,
  httpError,
  importFileTooLarge,
  modelRefused,
  threadNotFound,
} from '../chat.errors';
import {
  focusOf,
  focusTools,
  toAgentTree,
  toConfirmation,
  toHistoryEntry,
  toPending,
  toWindowFields,
  trainingOf,
  nextTurnOf,
} from './conversation-view';
import { TEST_RUN_SUMMARY_TOOLS, testRunSummary } from './test-run-summary';
import { decodeThreadCursor, encodeRowCursor } from './thread-cursor';
import { toThreadSummary } from './thread-summary';
import { ownedRoot } from './owned-root';
import { TitleService } from './title.service';
import { TrainingService } from '../../training/training.service';
import { documentNumber } from '../mentions/mention-rules';
import { MentionsService } from '../mentions/mentions.service';
import { PromptsService } from '../prompts/prompts.service';
import { toDelayedMessage } from '../delayed/delayed-message';

/**
 * A message as its sender composed it: the text, the chip, the files, the plan mark and the mentions' references
 * (composer-context KD-3).
 */
export type OutgoingMessage = Pick<
  SendThreadMessageRequest,
  'text' | 'recordId' | 'files' | 'plan' | 'mentions'
>;

/**
 * A message sent: its id (`null` — it started the conversation), whether it did, the title's state and its files —
 * the attached ones and those of its mentions' snapshots.
 */
export interface SentMessage {
  readonly messageId: string | null;
  readonly created: boolean;
  readonly untitled: boolean;
  readonly files: readonly FileSummary[];
}

/** The references of the messages' mentions in these entries (composer-context DC-5). */
function mentionRefsOf(entries: readonly AgentHistoryEntry[]): MentionRef[] {
  return entries.flatMap((entry) =>
    entry.kind === 'task' || entry.kind === 'user_message'
      ? entry.content.mentions.map(mentionRefOf)
      : [],
  );
}

type TreeDocumentRow = Awaited<
  ReturnType<DocumentsRepository['listInTree']>
>[number];

type TreeDocumentTextRow = NonNullable<
  Awaited<ReturnType<DocumentsRepository['findInTree']>>
>;

/**
 * A document row of the conversation's tree `rootId` as the web reads it (design-notepad.md): it is being written while
 * its run works; a root never finishes, so its own documents — the chat agent's and an import's — are never being
 * written (document-coediting KD-7, DC-9).
 */
function toDocumentSummary(
  {
    conversationId,
    status,
    updatedAt,
    proposalWriter,
    proposalAt,
    proposalBase,
    ...row
  }: TreeDocumentRow,
  rootId: string,
): DocumentSummary {
  return {
    ...row,
    agentId: conversationId,
    writing: conversationId !== rootId && !isFinished(status),
    updatedAt: updatedAt.toISOString(),
    // The proposal's fields are set or empty together (DD Data Model); `afterSave` — the current version is newer
    // than its base (KD-3).
    proposal:
      proposalWriter === null || proposalAt === null || proposalBase === null
        ? null
        : {
            writer: proposalWriter,
            at: proposalAt.toISOString(),
            afterSave: row.version > proposalBase,
          },
  };
}

/** The whole document of the conversation's tree `rootId` as the web reads it. */
function toDocument(
  row: TreeDocumentTextRow,
  rootId: string,
  readOnly: boolean,
): Document {
  return {
    ...toDocumentSummary(row, rootId),
    text: row.text,
    proposalText: row.proposalText,
    readOnly,
  };
}

type DocumentVersionRow = NonNullable<
  Awaited<ReturnType<DocumentsRepository['version']>>
>;

function toDocumentVersionSummary({
  at,
  kind,
  ...row
}: Omit<DocumentVersionRow, 'text'>): DocumentVersionSummary {
  return {
    ...row,
    kind: DocumentVersionKindSchema.parse(kind),
    at: at.toISOString(),
  };
}

/** The request of a page of roots after `cursor` (from the start without it), read one past the page. */
function pageRequest(cursor: string | undefined): {
  limit: number;
  after?: RootPosition;
} {
  const limit = THREAD_PAGE_SIZE + 1;
  if (cursor === undefined) return { limit };
  const position = decodeThreadCursor(cursor);
  return { limit, after: { at: new Date(position.u), rootId: position.i } };
}

/** The page of roots read by {@link pageRequest} and the cursor of the next one over the time the page is ordered by. */
function pageOf(
  roots: readonly RootSession[],
  timeOf: (root: RootSession) => Date,
): { page: RootSession[]; nextCursor: string | null } {
  const page = roots.slice(0, THREAD_PAGE_SIZE);
  const last = page.at(-1);
  return {
    page,
    nextCursor:
      roots.length > THREAD_PAGE_SIZE && last
        ? encodeRowCursor(timeOf(last), last.rootId)
        : null,
  };
}

/** The archive time of a root of the archive page: the page reads only archived roots. */
function archivedAtOf(root: RootSession): Date {
  if (root.archivedAt === null)
    throw new Error(`Root ${root.rootId} on the archive page is not archived`);
  return root.archivedAt;
}

/**
 * Conversations over agents (design-chat.md, Flows 1, 2, 6): a conversation is the root session of the
 * library record `chat` (design-runtime.md, KD-7), and its id is the root's. It appears with its first
 * message — `create` only hands out an id. Agents are reached only through the operations of the agents package; a
 * message's record chip is checked in the library. An id without a live root session of the employee
 * — never used, deleted, or another employee's — is `THREAD_NOT_FOUND` on every route; only a never
 * used id starts a conversation with the first send. A deleted conversation answers as a missing one
 * everywhere, the send included: its rows stay and keep its id taken.
 */
@Injectable()
export class ConversationsService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly titles: TitleService,
    private readonly mentions: MentionsService,
    /** The rule of the starred: which messages of the window are (composer-context KD-4). */
    private readonly prompts: PromptsService,
    @Inject(ViewOperations) private readonly views: ViewOperations,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ControlOperations) private readonly control: ControlOperations,
    @Inject(StartOperations) private readonly starts: StartOperations,
    @Inject(TaskControl) private readonly tasks: TaskControl,
    @Inject(Inbox) private readonly inbox: Inbox,
    private readonly library: LibraryService,
    /** The check of a conversation's model choice (turn-context KD-2). */
    private readonly access: AccessService,
    /** The readiness of a chosen model's provider. */
    @Inject(AgentsProviders) private readonly providers: AgentsProviders,
    @Inject(DocumentsRepository)
    private readonly documentRows: DocumentsRepository,
    /** The rule of changing a document (document-coediting KD-5). */
    @Inject(NotepadDocuments) private readonly notepad: NotepadDocuments,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(TrainingsRepository)
    private readonly trainings: TrainingsRepository,
    @Inject(AgentsRepository)
    private readonly agents: AgentsRepository,
    @Inject(ConversationTasksRepository)
    private readonly sessionTasks: ConversationTasksRepository,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    /** The employee's sections of the list (history-organisation KD-2). */
    @Inject(ConversationSectionsRepository)
    private readonly sectionRows: ConversationSectionsRepository,
    @Inject(SendKeysRepository) private readonly sendKeys: SendKeysRepository,
    @Inject(TrackerTasksRepository)
    private readonly trackerTasks: TrackerTasksRepository,
    /** The conversation's delayed messages for its view (composer-context KD-6). */
    @Inject(DelayedMessagesRepository)
    private readonly delayedRows: DelayedMessagesRepository,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: RuntimeTasksRepository,
    /** Whether the root answered since its last compaction (context-compaction KD-10). */
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    /** The rule of a trainer's conversation: whether it takes a message or a retry (trainer-continue KD-1). */
    private readonly training: TrainingService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.conversations' });
  }

  /**
   * GET /api/threads (history-organisation design-server.md, KD-3): a page of the dates groups, last changed first
   * (`THREAD_PAGE_SIZE`, `nextCursor`), without the pinned, sectioned and archived conversations. Without a cursor it
   * also carries every pinned conversation and every section of the employee with its conversations, all outside the
   * archive; with one both are `null`. Each conversation has its state (improvements design-server.md, Flow 4): the
   * facts of all of them are read in one query.
   */
  async list(ownerId: string, cursor?: string): Promise<ThreadListResponse> {
    const { page, nextCursor } = pageOf(
      await this.conversationOps.datePage({ ownerId, ...pageRequest(cursor) }),
      (root) => root.updatedAt,
    );
    if (cursor !== undefined) {
      const item = await this.listItems(page);
      return {
        threads: page.map(item),
        pinned: null,
        sections: null,
        nextCursor,
      };
    }
    const placed = await this.conversationOps.placedRoots(ownerId);
    const sections = await this.sectionRows.list(ownerId);
    const item = await this.listItems([...page, ...placed]);
    return {
      threads: page.map(item),
      pinned: placed.filter((root) => root.pinnedAt !== null).map(item),
      sections: sections.map((section) => ({
        ...section,
        threads: placed
          .filter((root) => root.sectionId === section.id)
          .map(item),
      })),
      nextCursor,
    };
  }

  /**
   * GET /api/archive (history-organisation design-server.md, KD-3): a page of the employee's archived conversations,
   * last archived first (`THREAD_PAGE_SIZE`, `nextCursor` over the archive time), without a state.
   */
  async archive(ownerId: string, cursor?: string): Promise<ArchiveResponse> {
    const { page, nextCursor } = pageOf(
      await this.conversationOps.archivePage({
        ownerId,
        ...pageRequest(cursor),
      }),
      archivedAtOf,
    );
    return { threads: page.map(toThreadSummary), nextCursor };
  }

  /**
   * The list items of these conversations: their states' facts are read in one query, and `answered` comes from the
   * same facts (read-marks KD-4).
   */
  private async listItems(
    roots: readonly RootSession[],
  ): Promise<(root: RootSession) => ThreadListItem> {
    const facts = new Map(
      (
        await this.conversations.stateFacts(
          roots.map((root) => root.rootId),
          QUESTION_TASK_TYPE,
        )
      ).map((row) => [row.rootId, row]),
    );
    return (root) => {
      const rootFacts = facts.get(root.rootId);
      return {
        ...toThreadSummary(root),
        state: rootFacts === undefined ? null : conversationState(rootFacts),
        answered: rootFacts !== undefined && rootFacts.lastAnswerSeq !== null,
        titleSetByHand: root.titleSetByHand,
      };
    };
  }

  /** The id of a new conversation. Nothing is written: the conversation appears with its first message. */
  create(): ThreadSummary {
    const now = new Date().toISOString();
    return {
      id: randomUUID(),
      title: null,
      createdAt: now,
      updatedAt: now,
      forkable: true,
      forkedFrom: null,
      forkCount: 0,
      notificationLevel: null,
      pinned: false,
      sectionId: null,
      archivedAt: null,
    };
  }

  /**
   * Flow 1 of design-fork.md and Flow 3 of improvements design-server.md: forks the owner's conversation — whole or
   * through the message `throughSeq` into a new one waiting for a message, or before the message `edit.seq` with the
   * edited text, which the fork answers. The edit's chip is checked first, as a send's. A boundary on no message it
   * may end at is 400 `VALIDATION_FAILED`, a refusal by the tree 409 `FORK_REFUSED` with its reason, a refused start
   * 409 `START_REFUSED`; nothing is created.
   */
  async fork(
    threadId: string,
    ownerId: string,
    { throughSeq, edit }: ForkRequest,
  ): Promise<ThreadSummary> {
    await this.owned(threadId, ownerId);
    const record =
      edit?.recordId === undefined
        ? undefined
        : await this.chipOf(ownerId, edit.recordId);
    // The edit's snapshots are made anew, in new files (DC-4); a refused fork leaves those files unsent (DD Risks).
    const snapshots =
      edit === undefined
        ? undefined
        : await this.mentions.snapshots(ownerId, edit.mentions ?? []);
    const forked = await this.conversationOps.fork({
      threadId,
      ownerId,
      ...(edit !== undefined
        ? {
            boundary: {
              kind: 'edit',
              seq: edit.seq,
              text: edit.text,
              ...(record === undefined ? {} : { record }),
              mentions: snapshots?.mentions ?? [],
              mentionFiles: snapshots?.files ?? [],
            },
          }
        : {}),
      ...(throughSeq !== undefined
        ? { boundary: { kind: 'through', throughSeq } }
        : {}),
    });
    if (forked.kind === 'not_a_message' || forked.kind === 'empty_edit')
      throw httpError('VALIDATION_FAILED');
    if (forked.kind === 'refused') throw forkRefused(forked.reason);
    return this.get(forked.threadId, ownerId);
  }

  /** The owner's live forks of the conversation, newest first. */
  async forks(threadId: string, ownerId: string): Promise<ThreadForksResponse> {
    await this.owned(threadId, ownerId);
    const forks = await this.conversationOps.forks(threadId, ownerId);
    return { threads: forks.map(toThreadSummary) };
  }

  /**
   * The outline of the owner's conversation, archived or not (history-organisation Flow 5): a row per employee
   * message and per answer of the main agent with text or without calls, by `seq`.
   */
  async outline(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadOutlineResponse> {
    await this.owned(threadId, ownerId);
    const entries = await this.conversationOps.outline(threadId);
    return {
      rows: entries.map((entry) => ({
        seq: entry.seq,
        author: entry.kind === 'model_answer' ? 'agent' : 'employee',
        text: entry.text,
        files: entry.fileNames,
        at: entry.createdAt.toISOString(),
      })),
    };
  }

  /**
   * The export file of the owner's conversation, archived or not (history-organisation Flow 3); 422 EXPORT_TOO_LARGE
   * when it would be larger than its limit.
   */
  async exportFile(
    threadId: string,
    ownerId: string,
  ): Promise<Extract<ConversationExport, { kind: 'file' }>> {
    const exported = await this.conversationOps.exportFile(
      await this.owned(threadId, ownerId),
    );
    if (exported.kind === 'too_large') throw exportTooLarge(exported.limitMb);
    return exported;
  }

  /**
   * Flow 4 of history-organisation: the export file into a new conversation of the employee of the session, who owns
   * it whoever wrote the file (AC-04.3). Not an export file is 400 IMPORT_INVALID, a file inside larger than the
   * current limit 413 IMPORT_FILE_TOO_LARGE with the first such file, a refused start 409 START_REFUSED; nothing is
   * created then. Returns the new conversation's summary and what it holds, for the log.
   */
  async importConversation(
    ownerId: string,
    file: Buffer,
    titleSuffix: string,
  ): Promise<{
    readonly thread: ThreadSummary;
    readonly entries: number;
    readonly documents: number;
    readonly files: number;
  }> {
    const imported = await this.conversationOps.importConversation({
      ownerId,
      text: file.toString('utf8'),
      titleSuffix,
    });
    if (imported.kind === 'invalid') throw httpError('IMPORT_INVALID');
    if (imported.kind === 'file_too_large')
      throw importFileTooLarge(imported.fileName, imported.limitMb);
    const { threadId, entries, documents, files } = imported;
    return {
      thread: await this.get(threadId, ownerId),
      entries,
      documents,
      files,
    };
  }

  async get(threadId: string, ownerId: string): Promise<ThreadSummary> {
    return toThreadSummary(await this.owned(threadId, ownerId));
  }

  async rename(
    threadId: string,
    ownerId: string,
    title: string,
  ): Promise<ThreadSummary> {
    const root = isUuid(threadId)
      ? await this.conversationOps.renameRoot(threadId, ownerId, title)
      : undefined;
    if (root === undefined) throw threadNotFound();
    return toThreadSummary(root);
  }

  /**
   * The employee's send (runtime-fixes design-send.md, KD-1, KD-2, Flow 1, Flow 2; composer-context KD-3): one
   * transaction takes the send key first, then sends the message without a key. A key this employee has already sent
   * is a repeat: `messageId` null and nothing is created. A refusal rolls the key back with the rest, so a send after
   * it runs anew. The title starts after the commit, for a new send only (DC-2). A first message may carry the model
   * and level of the new conversation (turn-context KD-2): a refused choice is 409 `MODEL_REFUSED`, and nothing is
   * created. A model without a level gets the model's recommended level (model-catalogue runtime KD-7).
   */
  async send(
    threadId: string,
    ownerId: string,
    { sendKey, model, reasoning, ...message }: SendThreadMessageRequest,
  ): Promise<SendMessageResponse> {
    const choice: ModelChoice | undefined =
      model === undefined
        ? undefined
        : {
            model,
            reasoning:
              reasoning ?? (await this.recommendedLevel(ownerId, model)),
          };
    const sent = await this.db.transaction(async () =>
      (await this.sendKeys.claim(ownerId, sendKey))
        ? this.sendWithoutKey(
            threadId,
            ownerId,
            message,
            choice === undefined ? {} : { choice },
          )
        : undefined,
    );
    this.logger.info('conversation send', {
      sendKey,
      ownerId,
      threadId,
      outcome: sent === undefined ? 'repeat' : 'new',
      fileIds: message.files ?? [],
      mentions: message.mentions ?? [],
    });
    if (sent === undefined) return { messageId: null };
    if (sent.untitled)
      this.titles.ensure({
        threadId,
        ownerId,
        ...(sent.created
          ? { first: { text: message.text, files: sent.files } }
          : {}),
      });
    return { messageId: sent.messageId };
  }

  /**
   * The send of a whole message without a send key (composer-context KD-3): the employee's send after its key, a
   * schedule's trigger (schedules KD-2, KD-6), the tracker's delegation and comment (task-tracker KD-3). The files it
   * names are the sender's own and the chip one he may use, both checked before any write: another's or a missing
   * file is 404 `FILE_NOT_FOUND`, a chip out of reach 404 `RECORD_NOT_FOUND` (conversation-files DC-2). A schedule's
   * mark goes into the message or the root's `task` entry; `title` names a new conversation, `trackerTask` marks its
   * root's input and `choice` is the model of a first message. The mentions' snapshots are made after those checks,
   * each after its owner check; an unavailable one is no error (AC-01.7). No title generation starts. It opens no
   * transaction: inside the caller's every write of the send — the snapshot files too — joins it, so the caller
   * commits the message with its own rows (Flow 1).
   */
  async sendWithoutKey(
    threadId: string,
    ownerId: string,
    { text, files: fileIds, recordId, plan, mentions = [] }: OutgoingMessage,
    options: {
      readonly schedule?: ScheduleMark;
      readonly title?: string;
      readonly trackerTask?: true;
      readonly choice?: ModelChoice;
    } = {},
  ): Promise<SentMessage> {
    if (!isUuid(threadId)) throw threadNotFound();
    const { files, record } = await this.checkedParts(ownerId, {
      files: fileIds,
      recordId,
    });
    const snapshots = await this.mentions.snapshots(ownerId, mentions);
    const messageFiles = [...files, ...snapshots.files];
    const { schedule, ...opening } = options;
    const delivered = await this.deliver(
      threadId,
      ownerId,
      text,
      {
        ...(record === undefined ? {} : { record }),
        ...(schedule === undefined ? {} : { schedule }),
        // Plan mode (turn-context KD-4): the mark goes into the message or the root's `task` entry.
        ...(plan === true ? { plan } : {}),
        ...(messageFiles.length === 0 ? {} : { files: messageFiles }),
        // A task mention is a snapshot only: no tracker mark, no task link (AC-01.8).
        mentions: snapshots.mentions,
      },
      opening,
    );
    return { ...delivered, files: messageFiles };
  }

  /**
   * The files and chip of a message, checked before any write (conversation-files DC-2): the sender's own files, else
   * 404 `FILE_NOT_FOUND`, and a chip he may use, else 404 `RECORD_NOT_FOUND`. A send and a delayed message's creation
   * check them alike.
   */
  async checkedParts(
    ownerId: string,
    {
      files: fileIds = [],
      recordId,
    }: Pick<OutgoingMessage, 'files' | 'recordId'>,
  ): Promise<{ readonly files: FileSummary[]; readonly record?: ChipRecord }> {
    const files = await this.files.ownSummaries(ownerId, fileIds);
    if (files === undefined) throw httpError('FILE_NOT_FOUND');
    if (recordId === undefined) return { files };
    return { files, record: await this.chipOf(ownerId, recordId) };
  }

  /**
   * DC-1: the first message creates the root, with the conversation's id and the text as its task (`messageId` null);
   * any later one goes into the root's queue and moves the conversation up. `untitled` — the conversation's title is
   * empty; `opening` — the title, the tracker mark and the model choice of a new conversation: a running one refuses
   * a choice with 400 `VALIDATION_FAILED`, a new one checks it first (turn-context KD-2). A root the start procedure refuses is `START_REFUSED` from `agents`, and
   * no conversation appears. The id of a deleted conversation is taken by its rows: `start` gets `TASK_EXISTS` and
   * `owned()` answers 404, for its owner and anyone else alike. A send to a conversation deleted meanwhile is
   * `AGENT_NOT_FOUND` of `agents`: the delete and the send take turns on the root task's lock.
   */
  private async deliver(
    threadId: string,
    ownerId: string,
    text: string,
    chip: {
      readonly record?: ChipRecord;
      readonly schedule?: ScheduleMark;
      readonly plan?: true;
      readonly files?: readonly FileSummary[];
      readonly mentions?: readonly Mention[];
    },
    opening: {
      readonly title?: string;
      readonly trackerTask?: true;
      readonly choice?: ModelChoice;
    } = {},
  ): Promise<{
    readonly messageId: string | null;
    readonly created: boolean;
    readonly untitled: boolean;
  }> {
    const existing = await this.conversationOps.root(threadId, ownerId);
    if (opening.choice !== undefined) {
      if (existing !== undefined) throw httpError('VALIDATION_FAILED');
      await this.checkChoice(ownerId, opening.choice);
    }
    if (
      existing === undefined &&
      (await this.start(threadId, ownerId, text, { ...chip, ...opening }))
    )
      return { messageId: null, created: true, untitled: true };
    // The id is taken: by the employee's root (`start` lost to a simultaneous first send), or by a
    // task that is not their conversation, another employee's included.
    const root = existing ?? (await this.owned(threadId, ownerId));
    // A trainer's conversation (trainer-continue KD-1, KD-2): the check and the spend window commit with the message.
    const trainingRow = await this.trainings.find(threadId);
    const { messageId } = await this.db.transaction(async () => {
      if (trainingRow !== undefined)
        await this.training.admit(trainingRow, ownerId, 'message');
      return this.control.send({ agentId: threadId, ownerId, text, ...chip });
    });
    await this.conversationOps.touchRoot(threadId, ownerId);
    return { messageId, created: false, untitled: root.title === '' };
  }

  /**
   * PUT /threads/:threadId/model (turn-context KD-2, Flow 1): checks the model and level and saves them as the
   * conversation's choice for its next turn. A malformed, missing or foreign id is `THREAD_NOT_FOUND`; a refused choice
   * is 409 `MODEL_REFUSED`, and the earlier choice stays.
   */
  async setModel(
    threadId: string,
    ownerId: string,
    choice: ModelChoice,
  ): Promise<ModelChoice> {
    await this.owned(threadId, ownerId);
    await this.checkChoice(ownerId, choice);
    if (!(await this.conversations.setNextChoice(threadId, ownerId, choice)))
      throw threadNotFound();
    this.logger.info('conversation model chosen', {
      threadId,
      ownerId,
      model: choice.model,
      reasoning: choice.reasoning,
    });
    return choice;
  }

  /**
   * The recommended level of the model by the employee's verdict (model-catalogue runtime KD-3); `off` on a refusal,
   * which the choice check then answers with its reason.
   */
  private async recommendedLevel(
    ownerId: string,
    model: string,
  ): Promise<ReasoningLevel> {
    const verdict = await this.access.model(ownerId, model, ownerId);
    return verdict.kind === 'allowed'
      ? recommendedReasoningLevel(verdict.reasoningLevels)
      : 'off';
  }

  /** A choice the employee may not make is 409 `MODEL_REFUSED` with the reason (NFR-01). */
  private async checkChoice(
    ownerId: string,
    choice: ModelChoice,
  ): Promise<void> {
    const refusal = await this.access.modelChoice(ownerId, choice, (names) =>
      this.providers.readiness(names),
    );
    if (refusal !== null) throw modelRefused(refusal);
  }

  /**
   * Flow 4 of improvements design-server.md: raises the owner's «seen through» mark of the conversation to
   * `throughSeq`, or without it to its last entry (read-marks KD-1), never down and never past its last entry. The
   * same commit sends `summary` (read-marks KD-3). A malformed, missing, deleted or foreign id is `THREAD_NOT_FOUND`.
   */
  async markSeen(
    threadId: string,
    ownerId: string,
    throughSeq: number | undefined,
  ): Promise<void> {
    await this.markWithSummary(threadId, ownerId, () =>
      this.conversations.markSeen(threadId, ownerId, throughSeq),
    );
  }

  /**
   * PUT /threads/:threadId/unread (read-marks KD-2): lowers the owner's «seen through» mark to just before the main
   * agent's last answer, never up; a conversation without such an answer keeps it. The same commit sends `summary`
   * (KD-3). A malformed, missing, deleted or foreign id is `THREAD_NOT_FOUND`.
   */
  async markUnread(threadId: string, ownerId: string): Promise<void> {
    await this.markWithSummary(threadId, ownerId, () =>
      this.conversations.markUnread(threadId, ownerId),
    );
  }

  /** One transaction with the mark's write and the conversation's `summary`; nothing is sent for a missing root. */
  private async markWithSummary(
    threadId: string,
    ownerId: string,
    mark: () => Promise<boolean>,
  ): Promise<void> {
    const marked =
      isUuid(threadId) &&
      (await this.db.transaction(async () => {
        if (!(await mark())) return false;
        await this.signalSummary(threadId, ownerId);
        return true;
      }));
    if (!marked) throw threadNotFound();
  }

  /**
   * Flow 4 of live-feed design-server.md: writes the owner's own level of the conversation, `null` — as the owner's
   * default, with the conversation's `summary` event in the same transaction. A malformed, missing, deleted or
   * foreign id is `THREAD_NOT_FOUND`, and nothing is written or sent.
   */
  async setNotificationLevel(
    threadId: string,
    ownerId: string,
    level: NotificationLevel | null,
  ): Promise<void> {
    const written =
      isUuid(threadId) &&
      (await this.db.transaction(async () => {
        if (
          !(await this.conversations.setNotificationLevel(
            threadId,
            ownerId,
            level,
          ))
        )
          return false;
        await this.signalSummary(threadId, ownerId);
        return true;
      }));
    if (!written) throw threadNotFound();
    this.logger.info('conversation notification level set', {
      threadId,
      ownerId,
      level,
    });
  }

  /**
   * PUT /threads/:threadId/place (history-organisation KD-1, KD-4): pinned now and out of its section, in the
   * employee's section and unpinned, or in the dates groups; the archive mark stays. Another's, missing or malformed
   * section is 404 `SECTION_NOT_FOUND` and the place stays; the same commit sends `summary`.
   */
  async setPlace(
    threadId: string,
    ownerId: string,
    place: ThreadPlaceRequest,
  ): Promise<void> {
    if (!isUuid(threadId)) throw threadNotFound();
    const sectionId = place.place === 'section' ? place.sectionId : null;
    const written = await this.db.transaction(async () => {
      if (
        sectionId !== null &&
        (!isUuid(sectionId) ||
          (await this.sectionRows.find(sectionId, ownerId)) === undefined)
      )
        throw httpError('SECTION_NOT_FOUND');
      if (
        !(await this.conversations.setPlace(threadId, ownerId, {
          pinned: place.place === 'pinned',
          sectionId,
        }))
      )
        return false;
      await this.signalSummary(threadId, ownerId);
      return true;
    });
    if (!written) throw threadNotFound();
    this.logger.info('conversation place set', {
      threadId,
      ownerId,
      place: place.place,
      sectionId,
    });
  }

  /**
   * PUT /threads/:threadId/archived (history-organisation KD-1, KD-4): archives the conversation now or takes it out;
   * its place stays. The same commit sends `summary`.
   */
  async setArchived(
    threadId: string,
    ownerId: string,
    archived: boolean,
  ): Promise<void> {
    const written =
      isUuid(threadId) &&
      (await this.db.transaction(async () => {
        if (
          !(await this.conversations.setArchived(threadId, ownerId, archived))
        )
          return false;
        await this.signalSummary(threadId, ownerId);
        return true;
      }));
    if (!written) throw threadNotFound();
    this.logger.info('conversation archive set', {
      threadId,
      ownerId,
      archived,
    });
  }

  /** The owner's live `summary` of the conversation, delivered when the open transaction commits (live-feed). */
  private signalSummary(threadId: string, ownerId: string): Promise<void> {
    return signalConversation(this.signals, {
      ownerId,
      event: { type: 'change', data: { threadId, kind: 'summary' } },
    });
  }

  /** Flow 2, FR-16: interrupts the root's step; `not_active` when the root is not active. */
  async interrupt(
    threadId: string,
    ownerId: string,
  ): Promise<InterruptResponse> {
    await this.owned(threadId, ownerId);
    return {
      outcome: await this.control.interrupt({ agentId: threadId, ownerId }),
    };
  }

  /**
   * POST /threads/:threadId/retry (turn-context KD-5, Flow 3): retries the root's failed turn. A malformed, missing or
   * foreign id is `THREAD_NOT_FOUND`; a root that is not retryable is 409 `RETRY_NOT_AVAILABLE`. A trainer's
   * conversation first passes its closing reason and the revival's checks, and keeps its cap (trainer-continue KD-1, KD-2).
   */
  async retry(threadId: string, ownerId: string): Promise<void> {
    await this.owned(threadId, ownerId);
    const trainingRow = await this.trainings.find(threadId);
    if (trainingRow !== undefined)
      await this.training.admit(trainingRow, ownerId, 'retry');
    await this.control.retry({ agentId: threadId, ownerId });
  }

  /**
   * POST /threads/:threadId/compact (context-compaction KD-8, Flow 4): puts the employee's command to compact the
   * history in the root's queue. A malformed, missing, deleted or foreign id is `THREAD_NOT_FOUND`; a training is 409
   * `COMPACT_NOT_AVAILABLE` before anything is written; so is a root the message did not wake or that failed, checked
   * by `ControlOperations.compact` in the transaction that writes the message.
   */
  async compact(threadId: string, ownerId: string): Promise<void> {
    await this.owned(threadId, ownerId);
    if ((await this.trainings.find(threadId)) !== undefined)
      throw httpError('COMPACT_NOT_AVAILABLE');
    await this.control.compact({ agentId: threadId, ownerId });
  }

  /**
   * Flow 6: the root's tree is stopped and marked deleted together with the root session, in one
   * transaction; the rows stay. A conversation deleted meanwhile is `AGENT_NOT_FOUND` of `agents`.
   */
  async delete(threadId: string, ownerId: string): Promise<void> {
    await this.owned(threadId, ownerId);
    await this.conversationOps.deleteRoot(threadId, ownerId);
  }

  /**
   * The conversation as the web reads it (design-chat.md, ConversationView): the chat status, a window of
   * the root's history (live-feed KD-5), its queue, the decisions of the whole tree in every status, the
   * agents under the root and the record in focus (deep-agents KD-6), read from a selection of the root's
   * history (live-feed KD-6), the tracker task linked to it, read after the owner check (task-tracker KD-1), and its
   * delayed messages by term (composer-context KD-6): a deleted conversation is missing, so its rows show nowhere.
   */
  async view(
    threadId: string,
    ownerId: string,
    query: HistoryQuery,
  ): Promise<ConversationView> {
    const owned = await this.owned(threadId, ownerId);
    const thread = toThreadSummary(owned);
    const [
      task,
      views,
      window,
      messages,
      confirmations,
      training,
      tracked,
      conversation,
      delayed,
    ] = await Promise.all([
      this.tasks.get(threadId, ownerId),
      this.views.list(threadId, ownerId),
      this.views.window({
        agentId: threadId,
        ownerId,
        ...query,
        limit: HISTORY_PAGE_SIZE,
      }),
      this.inbox.listPending(threadId, ownerId),
      this.views.confirmations(threadId, ownerId),
      this.trainings.find(threadId),
      this.trackerTasks.findByConversation(threadId),
      this.conversations.find(threadId),
      this.delayedRows.listOfConversation(threadId, ownerId),
    ]);
    const root = views.find((view) => view.agentId === threadId);
    if (root === undefined || conversation === undefined)
      throw new Error(`Conversation ${threadId} has no view of its root`);
    const decisions = confirmations.map((confirmation) =>
      toConfirmation(confirmation, views),
    );
    const rootDecisions = decisions.filter(
      (decision) => decision.agentId === threadId,
    );
    const [
      focusEntries,
      run,
      unavailableMentions,
      starredSeqs,
      closedReason,
      compactable,
    ] = await Promise.all([
      this.selection(threadId, ownerId, focusTools(rootDecisions)),
      this.runSummary(threadId, ownerId, training, task),
      this.mentions.unavailable(ownerId, mentionRefsOf(window.entries)),
      this.prompts.starredSeqs(threadId, ownerId, window.entries),
      training === undefined ? null : this.training.closedReason(training),
      this.compactable(threadId, task, training !== undefined),
    ]);
    return {
      thread,
      chat: {
        // A trainer's conversation is an ordinary one while it takes a message (trainer-continue KD-1).
        ...chatStatus({ root, task, training: closedReason !== null }),
        rootAgentId: threadId,
        ...nextTurnOf(conversation),
        // A trainer's failed turn is retried while its conversation takes one; the rights come with the answer.
        retryable: closedReason === null && isRetryable(root),
        compactable,
        waitReason: root.waitReason,
      },
      ...toWindowFields(window, query),
      pending: toPending(messages, views, confirmations),
      decisions,
      agents: toAgentTree(views, threadId),
      focus: focusOf(
        focusEntries,
        rootDecisions,
        views.filter((view) => view.parentId === threadId),
      ),
      training: trainingOf(
        training,
        threadId,
        training?.agentId == null
          ? undefined
          : await this.agents.findAny(training.agentId),
        run,
        closedReason,
      ),
      seenThroughSeq: owned.seenThroughSeq,
      trackerTask:
        tracked === undefined
          ? null
          : { id: tracked.task.id, title: tracked.task.title },
      unavailableMentions,
      starredSeqs,
      delayed: delayed.map(toDelayedMessage),
    };
  }

  /**
   * The view's `compactable` (context-compaction KD-10): the conversation's state by the list's rule, the root's
   * status, whether it is a training, whether the root answered since its last compaction, and whether a sent `task`
   * call of the root is still open.
   */
  private async compactable(
    threadId: string,
    root: Task,
    training: boolean,
  ): Promise<boolean> {
    const [[facts], answered, delegating] = await Promise.all([
      this.conversations.stateFacts([threadId], QUESTION_TASK_TYPE),
      this.messageRows.answeredSinceCompaction(threadId),
      this.conversationOps.openDelegation(threadId),
    ]);
    if (facts === undefined)
      throw new Error(`Conversation ${threadId} has no state facts`);
    return isCompactable({
      state: conversationState(facts),
      rootStatus: root.status,
      training,
      answered,
      delegating,
    });
  }

  /**
   * The test run's summary (KD-9) from its row, root, pool, versions, spend and the selection of the trainer's
   * history; null — the conversation is not a test run.
   */
  private async runSummary(
    threadId: string,
    ownerId: string,
    row: TrainingRow | undefined,
    root: Task,
  ): Promise<TestRunSummary | null> {
    if (row?.description == null) return null;
    const [entries, pool, proposed, agent, takenAgent] = await Promise.all([
      this.selection(threadId, ownerId, TEST_RUN_SUMMARY_TOOLS),
      this.sessionTasks.list(row.id),
      this.agents.trainingVersions(row.id),
      row.agentId === null ? undefined : this.agents.findAny(row.agentId),
      row.takenAgentId === null
        ? undefined
        : this.agents.findAny(row.takenAgentId),
    ]);
    return testRunSummary({
      row,
      root,
      pool,
      proposed: proposed.length,
      agent,
      takenAgent,
      entries,
    });
  }

  /** The successful results of the root's named tools and the employee's first message after each (live-feed KD-6). */
  private async selection(
    threadId: string,
    ownerId: string,
    tools: readonly string[],
  ): Promise<HistoryEntry[]> {
    return (await this.views.successfulResults(threadId, ownerId, tools)).map(
      toHistoryEntry,
    );
  }

  /** The agents of the conversation under its root (AC-24.1). */
  async agentsTree(threadId: string, ownerId: string): Promise<AgentNode[]> {
    await this.owned(threadId, ownerId);
    return toAgentTree(await this.views.list(threadId, ownerId), threadId);
  }

  /** The documents of every run in the conversation, most recently changed first (KD-7). */
  async documents(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadDocumentsView> {
    await this.owned(threadId, ownerId);
    const rows = await this.documentRows.listInTree(threadId);
    return { documents: rows.map((row) => toDocumentSummary(row, threadId)) };
  }

  /** One document of the conversation's runs, with whether the employee may write it (DC-1). */
  async document(
    threadId: string,
    ownerId: string,
    documentId: string,
  ): Promise<Document> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    return toDocument(row, threadId, await this.readOnly(threadId));
  }

  /** PUT …/documents/:documentId (Flow 1): the employee's text as a new version from `expectedVersion`. */
  saveDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
    body: SaveDocumentBody,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.saveByEmployee(read, body.text, body.expectedVersion),
    );
  }

  /** POST …/documents/:documentId/revert (FR-04): the text of `body.version` as a new version `reverted`. */
  revertDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
    body: RevertDocumentBody,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.revertByEmployee(read, body),
    );
  }

  /** POST …/documents/:documentId/proposal/accept (Flow 3): the proposal's text as a new version `accepted`. */
  acceptProposal(
    threadId: string,
    ownerId: string,
    documentId: string,
    body: AcceptProposalBody,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.acceptByEmployee(read, body.expectedVersion),
    );
  }

  /** POST …/documents/:documentId/proposal/reject (FR-03): the proposal is gone, the saved text stays. */
  rejectProposal(
    threadId: string,
    ownerId: string,
    documentId: string,
  ): Promise<Document> {
    return this.changeDocument(threadId, ownerId, documentId, (read) =>
      this.notepad.rejectByEmployee(read),
    );
  }

  /** GET …/documents/:documentId/versions: the document's versions, newest first, without texts (FR-04). */
  async documentVersions(
    threadId: string,
    ownerId: string,
    documentId: string,
  ): Promise<DocumentVersionsView> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    const versions = await this.documentRows.versions(row.id);
    return { versions: versions.map(toDocumentVersionSummary) };
  }

  /** GET …/documents/:documentId/versions/:version: one version with its text; a number it never had is 404. */
  async documentVersion(
    threadId: string,
    ownerId: string,
    documentId: string,
    version: string,
  ): Promise<DocumentVersion> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    const number = documentNumber(version);
    const found =
      number === undefined
        ? undefined
        : await this.documentRows.version(row.id, number);
    if (found === undefined) throw httpError('DOCUMENT_NOT_FOUND');
    return { ...toDocumentVersionSummary(found), text: found.text };
  }

  /**
   * A writing operation of the employee on a document (C3 «операция сотрудника»): the conversation, the document in
   * its tree, the read-only rule, then one transaction with the change, the live `documents` signal (Invariant 5) and
   * the document read back. 404 → 409 read-only → 409 version → 404 proposal → 400 source.
   */
  private async changeDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
    change: (
      read: EmployeeRead,
    ) => Promise<EmployeeRevert | EmployeeAccept | EmployeeReject>,
  ): Promise<Document> {
    const row = await this.treeDocument(threadId, ownerId, documentId);
    if (await this.readOnly(threadId)) throw httpError('DOCUMENT_READ_ONLY');
    return this.db.transaction(async () => {
      const outcome = await change(row);
      if (outcome.kind === 'no_proposal') throw httpError('PROPOSAL_NOT_FOUND');
      if (outcome.kind === 'changed')
        throw httpError('DOCUMENT_VERSION_CONFLICT');
      if (outcome.kind === 'invalid_source')
        throw apiError(400, 'VALIDATION_FAILED', [
          'version: the current version or a version the document never had',
        ]);
      await signalConversation(this.signals, {
        ownerId,
        event: { type: 'change', data: { threadId, kind: 'documents' } },
      });
      const written = await this.documentRows.findInTree(threadId, row.id);
      if (written === undefined)
        throw new Error(`Document ${row.id} left its tree while written`);
      return toDocument(written, threadId, false);
    });
  }

  /**
   * The document of the conversation's tree. The rows are bound to the tree only, so the owner check is here; a
   * number that is not one, or of a document outside this tree, is `DOCUMENT_NOT_FOUND`.
   */
  private async treeDocument(
    threadId: string,
    ownerId: string,
    documentId: string,
  ) {
    await this.owned(threadId, ownerId);
    const id = documentNumber(documentId);
    const row =
      id === undefined
        ? undefined
        : await this.documentRows.findInTree(threadId, id);
    if (row === undefined) throw httpError('DOCUMENT_NOT_FOUND');
    return row;
  }

  /**
   * The read-only rule of the conversation's documents (document-coediting DC-1): a trainer's conversation while it
   * takes no message, as the view's `training.closedReason` (trainer-continue KD-1).
   */
  private async readOnly(threadId: string): Promise<boolean> {
    const training = await this.trainings.find(threadId);
    return (
      training !== undefined &&
      (await this.training.closedReason(training)) !== null
    );
  }

  /** The files the entries of the conversation's tree refer to, newest first (conversation-files Flow 3). */
  async fileList(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadFilesResponse> {
    await this.owned(threadId, ownerId);
    return { files: await this.files.listInTree(threadId, ownerId) };
  }

  /**
   * One file of the conversation with its bytes. An id that is not a UUID, another's, a missing file and one no entry
   * of the tree refers to (an upload never sent included) are `FILE_NOT_FOUND` (DC-13, DC-14).
   */
  async file(
    threadId: string,
    ownerId: string,
    fileId: string,
  ): Promise<FileRow> {
    await this.owned(threadId, ownerId);
    const file = isUuid(fileId)
      ? await this.files.findInTree(threadId, fileId, ownerId)
      : undefined;
    if (file === undefined) throw httpError('FILE_NOT_FOUND');
    return file;
  }

  /**
   * Starts the root of the conversation `threadId` from its first message; `false` when the id is
   * taken (`TASK_EXISTS`: the start waited for the task that took it), and nothing was started.
   */
  private async start(
    threadId: string,
    ownerId: string,
    text: string,
    chip: {
      readonly record?: ChipRecord;
      readonly schedule?: ScheduleMark;
      readonly plan?: true;
      readonly files?: readonly FileSummary[];
      readonly mentions?: readonly Mention[];
      readonly title?: string;
      readonly trackerTask?: true;
      readonly choice?: ModelChoice;
    },
  ): Promise<boolean> {
    try {
      await this.starts.start({
        agentId: threadId,
        ownerId,
        prompt: text,
        description: rootDescription(text),
        ...chip,
      });
      return true;
    } catch (error) {
      if (error instanceof RuntimeError && error.code === 'TASK_EXISTS')
        return false;
      throw error;
    }
  }

  /**
   * The chip of a message: a skill of the employee's list with any flag (plugins design-skills.md, KD-6),
   * or an agent his main chat may start (the one launch-set rule of `agents`). An invisible, another's
   * personal, a disabled agent, a deleted or missing record and an id that is not a UUID (`resolve`
   * answers it without a query) answer alike: 404 RECORD_NOT_FOUND of the library.
   */
  private async chipOf(ownerId: string, recordId: string): Promise<ChipRecord> {
    const resolved = await this.library.resolve(ownerId, recordId);
    if (
      resolved === null ||
      (resolved.kind !== 'skill' && !inRootLaunchSet(resolved))
    )
      throw libraryError('RECORD_NOT_FOUND');
    return { id: resolved.id, kind: resolved.kind, name: resolved.name };
  }

  /** The owner's conversation; a malformed, missing or foreign id is `THREAD_NOT_FOUND`. */
  private owned(threadId: string, ownerId: string): Promise<RootSession> {
    return ownedRoot(this.conversationOps, threadId, ownerId);
  }
}
