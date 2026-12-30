import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type AgentHistoryEntry,
  type AgentView,
  AgentsProviders,
  ConversationFiles,
  type ConversationExport,
  conversationGrantEntry,
  inRootLaunchSet,
  descriptionOf,
  type RootSession,
  signalConversation,
  toRootSession,
  ShownMessages,
  ViewOperations,
  ConversationOperations,
  ControlOperations,
  StartOperations,
  ToolRegistry,
  isRetryable,
  compactionThreshold,
} from '@overture-os/agents';
import {
  type AgentNode,
  ASSISTANT_TASK_TYPE,
  type ChipRecord,
  type CliChoice,
  type ConversationTraining,
  type ConversationView,
  TRAINER_BUILTIN_KEY,
  type TrainerClosedReason,
  type FileSummary,
  type ForkRequest,
  type GrantedTool,
  HISTORY_PAGE_SIZE,
  type HistoryEntry,
  type HistoryQuery,
  type InterruptResponse,
  type Mention,
  type MentionRef,
  mentionRefOf,
  type MessageContext,
  type MessageTool,
  type ModelChoice,
  choosesTrainer,
  type ReasoningLevel,
  recommendedReasoningLevel,
  type NotificationLevel,
  type ScheduleMark,
  type SendThreadMessageRequest,
  type SendMessageResponse,
  THREAD_PAGE_SIZE,
  type ThreadForksResponse,
  type ThreadListItem,
  type ThreadListResponse,
  type ThreadOutlineResponse,
  type ArchiveResponse,
  ATTENTION_PAGE_SIZE,
  type ThreadListQuery,
  type ThreadPlaceRequest,
  type ThreadSummary,
  type ToolChoice,
  type ToolPair,
} from '@overture-os/contracts';
import {
  ConversationSectionsRepository,
  ConversationsRepository,
  Db,
  DelayedMessagesRepository,
  IdentityUsersRepository,
  MessagesRepository,
  ProjectsRepository,
  type RootPosition,
  RuntimeModelCallsRepository,
  RuntimeTasksRepository,
  SendKeysRepository,
  TrackerTasksRepository,
  type TrainingRow,
} from '@overture-os/db';
import {
  Inbox,
  QUESTION_TASK_TYPE,
  RuntimeError,
  type Task,
  TaskControl,
} from '@overture-os/runtime';
import { AccessService } from '../../access/access.service';
import { AuditLog } from '../../audit/audit-log';
import { isUuid } from '../../common/is-uuid';
import { LibraryService } from '../../library/library.service';
import {
  chatStatus,
  conversationState,
  conversationStateAt,
  isCompactable,
  isWorking,
} from './chat-status';
import { attentionPage, decodeAttentionCursor } from './attention-page';
import { exportTooLarge, importFileTooLarge } from '../chat.errors';
import {
  focusOf,
  focusTools,
  toAgentTree,
  toConfirmation,
  toHistoryEntry,
  shownPending,
  toPending,
  testRunSummaryOf,
  toWindowFields,
  nextTurnOf,
} from './conversation-view';
import { decodeThreadCursor, encodeRowCursor } from './thread-cursor';
import { toThreadSummary } from './thread-summary';
import { ownedOrdinaryRoot, ownedRoot } from './owned-root';
import { fileNamesTitle } from './title-rules';
import { TitleService } from './title.service';
import { TrainingService } from '../../training/training.service';
import { CliAccessService } from '../cli/cli-access.service';
import { MentionsService } from '../mentions/mentions.service';
import { ScreensService } from '../screens/screens.service';
import { PromptsService } from '../prompts/prompts.service';
import { shownDelayed } from '../delayed/delayed-message';
import { httpError } from '../../common/api-error';

/**
 * A message as its sender composed it: the text, the tools, the files, the mentions' references, what he had open and
 * the computer it was written on, `null` — the web, a schedule or an agent.
 */
export type OutgoingMessage = Pick<
  SendThreadMessageRequest,
  'text' | 'tools' | 'files' | 'mentions' | 'screen'
> & { readonly installationId: string | null };

/**
 * A message sent: its id (`null` — it started the conversation), whether it did, whether the conversation waits for a
 * title and the files the user attached.
 */
export interface SentMessage {
  readonly messageId: string | null;
  readonly created: boolean;
  readonly untitled: boolean;
  readonly files: readonly FileSummary[];
}

/** Where a message goes: the conversation, or an id nobody has used, which the message starts it under. */
interface SendTarget {
  readonly threadId: string;
  readonly existing: RootSession | undefined;
  /** The sender's permanent conversation with the assistant, begun or not. */
  readonly assistant: boolean;
}

/** Whether the start of a root made it; `false` — its id is taken: the start waited for the task that took it. */
async function isNew(start: Promise<unknown>): Promise<boolean> {
  try {
    await start;
    return true;
  } catch (error) {
    if (error instanceof RuntimeError && error.code === 'TASK_EXISTS')
      return false;
    throw error;
  }
}

/** The references of the messages' mentions in these entries but the closed ones, which name nothing. */
function mentionRefsOf(entries: readonly AgentHistoryEntry[]): MentionRef[] {
  return entries.flatMap((entry) =>
    entry.kind === 'task' || entry.kind === 'user_message'
      ? entry.content.mentions
          .map(mentionRefOf)
          .filter((ref): ref is MentionRef => ref.id !== null)
      : [],
  );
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
 * library record `chat` (design-runtime.md, KD-7), and its id is the root's. The user's permanent conversation with the
 * assistant is the root session of the record `assistant` under the id issued with his account. It appears with its first
 * message — `create` only hands out an id. Agents are reached only through the operations of the agents package; a
 * message's record chip is checked in the library. An id without a live root session of the user
 * — never used, deleted, or another user's — is `THREAD_NOT_FOUND` on every route; only a never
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
    private readonly screens: ScreensService,
    /** The rule of the starred: which messages of the window are (composer-context KD-4). */
    private readonly prompts: PromptsService,
    @Inject(ViewOperations) private readonly views: ViewOperations,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ControlOperations) private readonly control: ControlOperations,
    @Inject(StartOperations) private readonly starts: StartOperations,
    @Inject(TaskControl) private readonly tasks: TaskControl,
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(ShownMessages) private readonly shownMessages: ShownMessages,
    private readonly library: LibraryService,
    /** The check of a conversation's model choice (turn-context KD-2). */
    private readonly access: AccessService,
    /** The readiness of a chosen model's provider. */
    @Inject(AgentsProviders) private readonly providers: AgentsProviders,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    /** The user's sections of the list (history-organisation KD-2). */
    @Inject(ConversationSectionsRepository)
    private readonly sectionRows: ConversationSectionsRepository,
    @Inject(SendKeysRepository) private readonly sendKeys: SendKeysRepository,
    @Inject(TrackerTasksRepository)
    private readonly trackerTasks: TrackerTasksRepository,
    /** Whether the user sees the project a first message starts the conversation in. */
    private readonly projects: ProjectsRepository,
    /** Whose assistant conversation an unused id is. */
    private readonly users: IdentityUsersRepository,
    /** The conversation's delayed messages for its view (composer-context KD-6). */
    @Inject(DelayedMessagesRepository)
    private readonly delayedRows: DelayedMessagesRepository,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: RuntimeTasksRepository,
    /** Whether the root answered since its last compaction (context-compaction KD-10). */
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    /** The conversation's cost: the token log summed by its root (chat-elements KD-5). */
    @Inject(RuntimeModelCallsRepository)
    private readonly modelCalls: RuntimeModelCallsRepository,
    /** The rule of a trainer's conversation: whether it takes a message or a retry (trainer-continue KD-1). */
    private readonly training: TrainingService,
    private readonly cliAccess: CliAccessService,
    /** The titles of the tools allowed to the conversation. */
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly auditLog: AuditLog,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.conversations' });
  }

  /**
   * GET /api/threads (history-organisation design-server.md, KD-3): a page of the dates groups, last changed first
   * (`THREAD_PAGE_SIZE`, `nextCursor`), without the pinned, sectioned and archived conversations. Without a cursor it
   * also carries every pinned conversation and every section of the user with its conversations, all outside the
   * archive; with one both are `null`. Each conversation has its state (improvements design-server.md, Flow 4): the
   * facts of all of them are read in one query. `filter=attention` reads the notification centre instead
   * ({@link attention}).
   */
  async list(
    ownerId: string,
    { cursor, filter }: ThreadListQuery,
  ): Promise<ThreadListResponse> {
    if (filter === 'attention') return this.attention(ownerId, cursor);
    const { page, nextCursor } = pageOf(
      (await this.conversations.datePage(ownerId, pageRequest(cursor))).map(
        toRootSession,
      ),
      (root) => root.updatedAt,
    );
    if (cursor !== undefined) {
      const item = await this.listItems(page);
      return {
        threads: page.map(item),
        pinned: null,
        sections: null,
        nextCursor,
        counts: null,
        assistant: null,
      };
    }
    const placed = (await this.conversations.placedRoots(ownerId)).map(
      toRootSession,
    );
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
      counts: null,
      assistant: null,
    };
  }

  /**
   * GET /api/threads?filter=attention (attention-push KD-1): every conversation the user's list shows, in any place
   * and in the archive, whose state is waiting for him, a new answer or a failure — by group, newest `stateAt` first,
   * a page of `ATTENTION_PAGE_SIZE` after `cursor` — with each group's count over every page and the state of the
   * assistant's conversation, whichever page it is on.
   */
  private async attention(
    ownerId: string,
    cursor: string | undefined,
  ): Promise<ThreadListResponse> {
    const after =
      cursor === undefined ? undefined : decodeAttentionCursor(cursor);
    const roots = (await this.conversations.roots(ownerId)).map(toRootSession);
    const item = await this.listItems(roots);
    const page = attentionPage(roots.map(item), after, ATTENTION_PAGE_SIZE);
    const assistant = roots.find((root) => root.type === ASSISTANT_TASK_TYPE);
    return {
      ...page,
      pinned: null,
      sections: null,
      assistant: assistant === undefined ? null : item(assistant).state,
    };
  }

  /**
   * GET /api/archive (history-organisation design-server.md, KD-3): a page of the user's archived conversations,
   * last archived first (`THREAD_PAGE_SIZE`, `nextCursor` over the archive time), without a state.
   */
  async archive(ownerId: string, cursor?: string): Promise<ArchiveResponse> {
    const { page, nextCursor } = pageOf(
      (await this.conversations.archivePage(ownerId, pageRequest(cursor))).map(
        toRootSession,
      ),
      archivedAtOf,
    );
    return { threads: page.map(toThreadSummary), nextCursor };
  }

  /** The user's conversations of the project outside the archive, last changed first, with their states. */
  async ofProject(
    projectId: string,
    ownerId: string,
  ): Promise<ThreadListItem[]> {
    const roots = (
      await this.conversations.projectRoots(projectId, ownerId)
    ).map(toRootSession);
    return roots.map(await this.listItems(roots));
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
        stateAt:
          rootFacts === undefined
            ? null
            : (conversationStateAt(rootFacts)?.toISOString() ?? null),
        answered: rootFacts !== undefined && rootFacts.lastAnswerSeq !== null,
        titleSetByHand: root.titleSetByHand,
        projectId: root.projectId,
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
      executor: null,
    };
  }

  /**
   * Flow 1 of design-fork.md and Flow 3 of improvements design-server.md: forks the owner's conversation — whole or
   * through the message `throughSeq` into a new one waiting for a message, or before the message `edit.seq` with the
   * edited text, which the fork answers. The edit's tools and what the user had open are checked first, as a send's. A boundary on no message it
   * may end at is 400 `VALIDATION_FAILED`, a refusal by the tree 409 `FORK_REFUSED` with its reason, a refused start
   * 409 `START_REFUSED`; nothing is created.
   */
  async fork(
    threadId: string,
    ownerId: string,
    { throughSeq, edit }: ForkRequest,
    installationId: string | null,
  ): Promise<ThreadSummary> {
    await this.ownedOrdinary(threadId, ownerId);
    const tools = await this.resolvedTools(ownerId, edit?.tools);
    if (choosesTrainer(tools)) await this.training.checkTestRunStart(ownerId);
    // The edit's snapshots are made anew, in new files (DC-4); a refused fork leaves those files unsent (DD Risks).
    const edited =
      edit === undefined
        ? undefined
        : { ...edit, ...(await this.snapshots(ownerId, edit)) };
    const forked = await this.conversationOps.fork({
      threadId,
      ownerId,
      ...(edited !== undefined
        ? {
            boundary: {
              kind: 'edit',
              seq: edited.seq,
              text: edited.text,
              tools,
              mentions: edited.mentions,
              screen: edited.screen,
              installationId,
              snapshotFiles: edited.files,
            },
          }
        : {}),
      ...(throughSeq !== undefined
        ? { boundary: { kind: 'through', throughSeq } }
        : {}),
    });
    if (forked.kind === 'not_a_message' || forked.kind === 'empty_edit')
      throw httpError('VALIDATION_FAILED');
    if (forked.kind === 'refused')
      throw httpError('FORK_REFUSED', forked.reason);
    return this.get(forked.threadId, ownerId);
  }

  /** The owner's live forks of the conversation, newest first. */
  async forks(threadId: string, ownerId: string): Promise<ThreadForksResponse> {
    await this.owned(threadId, ownerId);
    const forks = await this.conversations.forks(threadId, ownerId);
    return { threads: forks.map(toRootSession).map(toThreadSummary) };
  }

  /**
   * The outline of the owner's conversation, archived or not (history-organisation Flow 5): a row per user
   * message and per answer of the main agent with text or without calls, by `seq`.
   */
  async outline(
    threadId: string,
    ownerId: string,
  ): Promise<ThreadOutlineResponse> {
    await this.owned(threadId, ownerId);
    const entries = await this.messageRows.outline(threadId);
    return {
      rows: entries.map((entry) => ({
        seq: entry.seq,
        author: entry.kind === 'model_answer' ? 'agent' : 'user',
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
   * Flow 4 of history-organisation: the export file into a new conversation of the user of the session, who owns
   * it whoever wrote the file (AC-04.3). Not an export file is 400 IMPORT_INVALID, a file inside larger than the
   * current limit 413 IMPORT_FILE_TOO_LARGE with the first such file, a refused start 409 START_REFUSED; nothing is
   * created then. Returns the new conversation's summary.
   */
  async importConversation(
    ownerId: string,
    file: Buffer,
    titleSuffix: string,
  ): Promise<ThreadSummary> {
    const imported = await this.conversationOps.importConversation({
      ownerId,
      text: file.toString('utf8'),
      titleSuffix,
    });
    if (imported.kind === 'invalid') throw httpError('IMPORT_INVALID');
    if (imported.kind === 'file_too_large')
      throw importFileTooLarge(imported.fileName, imported.limitMb);
    return this.get(imported.threadId, ownerId);
  }

  async get(threadId: string, ownerId: string): Promise<ThreadSummary> {
    return toThreadSummary(await this.owned(threadId, ownerId));
  }

  async rename(
    threadId: string,
    ownerId: string,
    title: string,
  ): Promise<ThreadSummary> {
    await this.ownedOrdinary(threadId, ownerId);
    const root = await this.conversationOps.renameRoot(
      threadId,
      ownerId,
      title,
    );
    if (root === undefined) throw httpError('THREAD_NOT_FOUND');
    return toThreadSummary(root);
  }

  /**
   * The user's send (runtime-fixes design-send.md, KD-1, KD-2, Flow 1, Flow 2; composer-context KD-3): one
   * transaction takes the send key first, then sends the message without a key. A key this user has already sent
   * is a repeat: `messageId` null and nothing is created. A refusal rolls the key back with the rest, so a send after
   * it runs anew. The title starts after the commit, for a new send only (DC-2). A first message may carry the model
   * and level of the new conversation (turn-context KD-2): a refused choice is 409 `MODEL_REFUSED`, and nothing is
   * created. A model without a level gets the model's recommended level. `projectId` is
   * the project a first message starts the conversation in. A conversation with a model takes neither `agentId` nor
   * `cli`: 400 `VALIDATION_FAILED`.
   */
  async send(
    threadId: string,
    ownerId: string,
    {
      sendKey,
      model,
      reasoning,
      projectId,
      agentId,
      cli,
      ...message
    }: SendThreadMessageRequest,
    installationId: string | null,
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
            { ...message, installationId },
            {
              ...(choice === undefined ? {} : { choice }),
              ...(projectId === undefined ? {} : { projectId }),
              ...(agentId === undefined ? {} : { cliAgentId: agentId }),
              ...(cli === undefined ? {} : { cliChoice: cli }),
            },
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
      screen: message.screen ?? null,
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
   * The send of a whole message without a send key (composer-context KD-3): the user's send after its key, a
   * schedule's trigger (schedules KD-2, KD-6), the tracker's delegation and comment (task-tracker KD-3). The files it
   * names are the sender's own and the chosen records ones he may use, all checked before any write: another's or a missing
   * file is 404 `FILE_NOT_FOUND`, a record out of reach 404 `RECORD_NOT_FOUND` (conversation-files DC-2); so is the right to ask for the
   * test-run trainer (`checkTestRunStart`), also of a delayed message when it goes out. A schedule's
   * mark goes into the message or the root's `task` entry; `fromAssistant` marks the user's words the assistant passes on to
   * a conversation already begun, which it follows from then on; `title` names a new conversation, `trackerTask` marks its
   * root's input, `choice` is the model of a first message and `projectId` the project of a new conversation, outside
   * projects without it. The mentions' snapshots are made after those checks,
   * each after its owner check; an unavailable one is no error. What the user had open is checked too, and one
   * closed to him refuses the send (`ScreensService`); without it the message carries its conversation alone. No title generation starts. It opens no
   * transaction: inside the caller's every write of the send — the snapshot files too — joins it, so the caller
   * commits the message with its own rows (Flow 1).
   */
  async sendWithoutKey(
    threadId: string,
    ownerId: string,
    {
      text,
      files: fileIds,
      tools: choices,
      installationId,
      ...referred
    }: OutgoingMessage,
    options: {
      readonly schedule?: ScheduleMark;
      readonly fromAssistant?: true;
      readonly title?: string;
      readonly trackerTask?: true;
      readonly choice?: ModelChoice;
      readonly projectId?: string;
      readonly cliAgentId?: string;
      readonly cliChoice?: CliChoice;
    } = {},
  ): Promise<SentMessage> {
    const target = await this.sendTarget(threadId, ownerId);
    const { files, tools } = await this.checkedParts(ownerId, {
      files: fileIds,
      tools: choices,
    });
    if (choosesTrainer(tools)) await this.training.checkTestRunStart(ownerId);
    const snapshots = await this.snapshots(ownerId, referred);
    const messageFiles = [...files, ...snapshots.files];
    const { schedule, fromAssistant, ...opening } = options;
    const delivered = await this.deliver(
      target,
      ownerId,
      text,
      {
        tools,
        ...(schedule === undefined ? {} : { schedule }),
        ...(fromAssistant === undefined ? {} : { fromAssistant }),
        ...(messageFiles.length === 0 ? {} : { files: messageFiles }),
        // A task mention is a snapshot only: no tracker mark, no task link (AC-01.8).
        mentions: snapshots.mentions,
        screen: snapshots.screen,
        installationId,
      },
      opening,
    );
    return { ...delivered, files };
  }

  /**
   * What the message refers to as it is kept: the checked screen, then the mentions with their snapshots, and the files
   * of the snapshots too long for the entry.
   */
  private async snapshots(
    ownerId: string,
    { screen, mentions = [] }: Pick<OutgoingMessage, 'screen' | 'mentions'>,
  ) {
    const open = await this.screens.checked(ownerId, screen);
    const mentioned = await this.mentions.snapshots(ownerId, mentions);
    return {
      screen: open.screen,
      mentions: mentioned.mentions,
      files: [...open.files, ...mentioned.files],
    };
  }

  /**
   * Where the owner's message goes. An id taken by a conversation he does not see, and an unused one issued to another
   * user for his assistant, is `THREAD_NOT_FOUND` before the message itself is checked.
   */
  private async sendTarget(
    threadId: string,
    ownerId: string,
  ): Promise<SendTarget> {
    if (!isUuid(threadId)) throw httpError('THREAD_NOT_FOUND');
    if ((await this.conversations.find(threadId)) === undefined) {
      const assistantOwner = await this.users.assistantOwner(threadId);
      if (assistantOwner !== undefined && assistantOwner !== ownerId)
        throw httpError('THREAD_NOT_FOUND');
      return {
        threadId,
        existing: undefined,
        assistant: assistantOwner === ownerId,
      };
    }
    const existing = await this.owned(threadId, ownerId);
    return {
      threadId,
      existing,
      assistant: existing.type === ASSISTANT_TASK_TYPE,
    };
  }

  /**
   * The files and tools of a message, checked before any write (conversation-files DC-2): the sender's own files, else
   * 404 `FILE_NOT_FOUND`, and records he may use, else 404 `RECORD_NOT_FOUND`. A send and a
   * delayed message's creation check them alike.
   */
  async checkedParts(
    ownerId: string,
    { files: fileIds = [], tools }: Pick<OutgoingMessage, 'files' | 'tools'>,
  ): Promise<{
    readonly files: FileSummary[];
    readonly tools: MessageTool[];
  }> {
    const files = await this.files.ownSummaries(ownerId, fileIds);
    if (files === undefined) throw httpError('FILE_NOT_FOUND');
    return { files, tools: await this.resolvedTools(ownerId, tools) };
  }

  /**
   * DC-1: the first message creates the root, with the conversation's id and the text as its task (`messageId` null);
   * any later one goes into the root's queue and moves the conversation up. `untitled` — the conversation has no
   * title yet and gets one, which the assistant's never does; `opening` — the title, the tracker mark, the model
   * choice and the project of a new conversation: a running one refuses a choice and another project than its own with 400 `VALIDATION_FAILED`, but the assistant's, which
   * another device may have begun meanwhile, goes on without the choice; a new one checks both first,
   * a project the owner does not see is 404 `PROJECT_NOT_FOUND`, and any project of a new conversation with the
   * assistant 409 `ASSISTANT_CONVERSATION`. With `cliAgentId` the new conversation, never the assistant's, is with that
   * agent's CLI, and its title is there at once; `cliChoice` is what such a conversation runs from its next turn on. A
   * root the start procedure refuses is `START_REFUSED` from `agents`, and
   * no conversation appears. The target is {@link sendTarget}'s: an id taken after it was read makes `start` get
   * `TASK_EXISTS`, and `owned()` answers. A send to a conversation deleted meanwhile is
   * `AGENT_NOT_FOUND` of `agents`: the delete and the send take turns on the root task's lock.
   */
  private async deliver(
    { threadId, existing, assistant }: SendTarget,
    ownerId: string,
    text: string,
    parts: {
      readonly tools: readonly MessageTool[];
      readonly schedule?: ScheduleMark;
      readonly fromAssistant?: true;
      readonly files?: readonly FileSummary[];
      readonly mentions: readonly Mention[];
      readonly screen: MessageContext['screen'];
      readonly installationId: string | null;
    },
    opening: {
      readonly title?: string;
      readonly trackerTask?: true;
      readonly choice?: ModelChoice;
      readonly projectId?: string;
      readonly cliAgentId?: string;
      readonly cliChoice?: CliChoice;
    } = {},
  ): Promise<{
    readonly messageId: string | null;
    readonly created: boolean;
    readonly untitled: boolean;
  }> {
    const { cliAgentId, cliChoice, ...started } = opening;
    if (
      cliAgentId !== undefined &&
      (existing !== undefined || assistant || opening.choice !== undefined)
    )
      throw httpError('VALIDATION_FAILED');
    if (existing !== undefined && opening.choice !== undefined && !assistant)
      throw httpError('VALIDATION_FAILED');
    if (existing === undefined) {
      if (opening.choice !== undefined)
        await this.checkChoice(ownerId, opening.choice);
      if (assistant && opening.projectId !== undefined)
        throw httpError('ASSISTANT_CONVERSATION');
      if (
        opening.projectId !== undefined &&
        (await this.projects.find(opening.projectId, ownerId)) === undefined
      )
        throw httpError('PROJECT_NOT_FOUND');
      if (cliAgentId !== undefined) {
        const cli = await this.cliAccess.start(
          ownerId,
          cliAgentId,
          parts.installationId,
        );
        const start = this.starts.startCli({
          ...parts,
          ...cli,
          agentId: threadId,
          ownerId,
          prompt: text,
          title:
            fileNamesTitle({ text, files: parts.files ?? [] }) ??
            text.trim().replaceAll(/\s+/g, ' '),
          choice: cliChoice ?? { model: null, effort: null },
          projectId: opening.projectId,
        });
        if (await isNew(start))
          return { messageId: null, created: true, untitled: false };
      } else if (cliChoice !== undefined) throw httpError('VALIDATION_FAILED');
      else if (
        await isNew(
          this.starts.start({
            agentId: threadId,
            ownerId,
            prompt: text,
            description: descriptionOf(text),
            ...parts,
            ...started,
            ...(assistant ? { assistant } : {}),
          }),
        )
      )
        return { messageId: null, created: true, untitled: !assistant };
    }
    // The id is taken: by the user's root (`start` lost to a simultaneous first send), or by a
    // task that is not their conversation, another user's included.
    const root = existing ?? (await this.owned(threadId, ownerId));
    if (opening.projectId !== undefined && opening.projectId !== root.projectId)
      throw httpError('VALIDATION_FAILED');
    if (root.executor === null) {
      if (cliChoice !== undefined) throw httpError('VALIDATION_FAILED');
    } else await this.cliAccess.check(threadId, parts.installationId);
    // A trainer's conversation (trainer-continue KD-1, KD-2): the check and the spend window commit with the message.
    const trainingRow = await this.training.ofConversation(threadId);
    const { messageId } = await this.db.transaction(async () => {
      if (trainingRow !== undefined)
        await this.training.admit(trainingRow, ownerId, 'message');
      if (parts.fromAssistant)
        await this.conversations.setFollowedByAssistant(threadId, true);
      if (cliChoice !== undefined)
        await this.conversations.update(threadId, { cli: cliChoice });
      const { screen, ...rest } = parts;
      return this.control.send({
        agentId: threadId,
        ownerId,
        text,
        ...rest,
        context: { projectId: root.projectId, threadId, screen },
      });
    });
    await this.conversations.touchRoot(threadId, ownerId);
    return {
      messageId,
      created: false,
      untitled: !assistant && root.title === '',
    };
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
    const { executor } = await this.owned(threadId, ownerId);
    // A CLI's model comes with a message, by the CLI's own name.
    if (executor !== null) throw httpError('VALIDATION_FAILED');
    await this.checkChoice(ownerId, choice);
    if (!(await this.conversations.setNextChoice(threadId, ownerId, choice)))
      throw httpError('THREAD_NOT_FOUND');
    return choice;
  }

  /**
   * The recommended level of the model by the user's verdict (model-catalogue runtime KD-3); `off` on a refusal,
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

  /** A choice the user may not make is 409 `MODEL_REFUSED` with the reason (NFR-01). */
  private async checkChoice(
    ownerId: string,
    choice: ModelChoice,
  ): Promise<void> {
    const refusal = await this.access.modelChoice(ownerId, choice, (names) =>
      this.providers.readiness(names),
    );
    if (refusal !== null) throw httpError('MODEL_REFUSED', refusal);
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
    await this.updateWithSummary(threadId, ownerId, () =>
      this.conversations.markSeen(threadId, ownerId, throughSeq),
    );
  }

  /**
   * PUT /threads/:threadId/unread (read-marks KD-2): lowers the owner's «seen through» mark to just before the main
   * agent's last answer, never up; a conversation without such an answer keeps it. The same commit sends `summary`
   * (KD-3). A malformed, missing, deleted or foreign id is `THREAD_NOT_FOUND`.
   */
  async markUnread(threadId: string, ownerId: string): Promise<void> {
    await this.updateWithSummary(threadId, ownerId, () =>
      this.conversations.markUnread(threadId, ownerId),
    );
  }

  /**
   * PUT /api/threads/seen (attention-push KD-3): raises the mark to the last entry, as {@link markSeen} without a number,
   * of every conversation of the owner the centre shows with a new answer or a failure, in the archive too, with each
   * one's `summary` — all in one transaction. A conversation waiting for him is not touched.
   */
  async markAllSeen(ownerId: string): Promise<void> {
    const marked = await this.db.transaction(async () => {
      const roots = await this.conversations.roots(ownerId);
      const facts = await this.conversations.stateFacts(
        roots.map((root) => root.rootId),
        QUESTION_TASK_TYPE,
      );
      let count = 0;
      for (const rootFacts of facts) {
        const state = conversationState(rootFacts);
        if (state !== 'new_answer' && state !== 'failed') continue;
        if (
          !(await this.conversations.markSeen(
            rootFacts.rootId,
            ownerId,
            undefined,
          ))
        )
          continue;
        await this.signalSummary(rootFacts.rootId, ownerId);
        count += 1;
      }
      return count;
    });
    this.logger.info('conversations marked seen', { ownerId, marked });
  }

  /** Write the change and signal the conversation's summary in one transaction, only for an existing root. */
  private async updateWithSummary(
    threadId: string,
    ownerId: string,
    update: () => Promise<boolean>,
  ): Promise<void> {
    const updated =
      isUuid(threadId) &&
      (await this.db.transaction(async () => {
        if (!(await update())) return false;
        await this.signalSummary(threadId, ownerId);
        return true;
      }));
    if (!updated) throw httpError('THREAD_NOT_FOUND');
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
    await this.updateWithSummary(threadId, ownerId, () =>
      this.conversations.setNotificationLevel(threadId, ownerId, level),
    );
  }

  /**
   * PUT /threads/:threadId/place (history-organisation KD-1, KD-4): pinned now and out of its section, in the
   * user's section and unpinned, or in the dates groups; the archive mark stays. Another's, missing or malformed
   * section is 404 `SECTION_NOT_FOUND` and the place stays; the same commit sends `summary`.
   */
  async setPlace(
    threadId: string,
    ownerId: string,
    place: ThreadPlaceRequest,
  ): Promise<void> {
    await this.ownedOrdinary(threadId, ownerId);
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
    if (!written) throw httpError('THREAD_NOT_FOUND');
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
    await this.ownedOrdinary(threadId, ownerId);
    await this.updateWithSummary(threadId, ownerId, () =>
      this.conversations.setArchived(threadId, ownerId, archived),
    );
  }

  /**
   * Takes the pair out of the conversation's permission; a pair that is not there changes nothing. A change, its audit
   * record and the conversation's `summary` are one transaction.
   */
  async revokeTool(
    threadId: string,
    ownerId: string,
    pair: ToolPair,
  ): Promise<void> {
    await this.owned(threadId, ownerId);
    const changed = await this.db.transaction(async () => {
      if (!(await this.conversations.revokeTool(threadId, pair))) return false;
      await this.auditLog.record(
        conversationGrantEntry('revoked', { ownerId, rootId: threadId, pair }),
      );
      await this.signalSummary(threadId, ownerId);
      return true;
    });
    this.logger.info('conversation tool revoked', {
      threadId,
      ownerId,
      server: pair.server,
      tool: pair.tool,
      changed,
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
    const trainingRow = await this.training.ofConversation(threadId);
    if (trainingRow !== undefined)
      await this.training.admit(trainingRow, ownerId, 'retry');
    await this.control.retry({ agentId: threadId, ownerId });
  }

  /**
   * POST /threads/:threadId/compact (context-compaction KD-8, Flow 4): puts the user's command to compact the
   * history in the root's queue. A malformed, missing, deleted or foreign id is `THREAD_NOT_FOUND`; a training is 409
   * `COMPACT_NOT_AVAILABLE` before anything is written; so is a root the message did not wake or that failed, checked
   * by `ControlOperations.compact` in the transaction that writes the message. A CLI compacts its own context, so the
   * command is refused as a message to it would be.
   */
  async compact(
    threadId: string,
    ownerId: string,
    installationId: string | null,
  ): Promise<void> {
    await this.owned(threadId, ownerId);
    if ((await this.training.ofConversation(threadId)) !== undefined)
      throw httpError('COMPACT_NOT_AVAILABLE');
    await this.cliAccess.check(threadId, installationId);
    await this.control.compact({ agentId: threadId, ownerId });
  }

  /**
   * Flow 6: the root's tree is stopped and marked deleted together with the root session, in one
   * transaction; the rows stay. A conversation deleted meanwhile is `AGENT_NOT_FOUND` of `agents`.
   */
  async delete(threadId: string, ownerId: string): Promise<void> {
    await this.ownedOrdinary(threadId, ownerId);
    await this.conversationOps.deleteRoot(threadId, ownerId);
  }

  /**
   * The conversation as the web reads it (design-chat.md, ConversationView): the chat status, a window of
   * the root's history (live-feed KD-5), its queue, the decisions of the whole tree in every status, the
   * agents under the root, the root's background scripts and the record in focus (deep-agents KD-6), read
   * from a selection of the root's history (live-feed KD-6), the tracker task linked to it, read after the owner check (task-tracker KD-1), and its
   * delayed messages by term (composer-context KD-6): a deleted conversation is missing, so its rows show nowhere.
   */
  async view(
    requestedThreadId: string,
    ownerId: string,
    query: HistoryQuery,
    installationId: string | null,
  ): Promise<ConversationView> {
    const owned = await this.owned(requestedThreadId, ownerId);
    const threadId = owned.rootId;
    const thread = toThreadSummary(owned);
    const [
      task,
      { agents: views, confirmations, scripts },
      window,
      messages,
      training,
      tracked,
      conversation,
      delayed,
      costUsd,
    ] = await Promise.all([
      this.tasks.get(threadId, ownerId),
      this.views.historyTree({
        agentId: threadId,
        rootId: threadId,
        ownerId,
        installationId,
      }),
      this.views.window({
        agentId: threadId,
        ownerId,
        ...query,
        limit: HISTORY_PAGE_SIZE,
      }),
      this.inbox.listPending(threadId, ownerId),
      this.training.ofConversation(threadId),
      this.trackerTasks.findByConversation(threadId),
      this.conversations.find(threadId),
      this.delayedRows.listOfConversation(threadId, ownerId),
      this.modelCalls.sumTree(threadId),
    ]);
    const root = views.find((view) => view.agentId === threadId);
    if (root === undefined || conversation === undefined)
      throw new Error(`Conversation ${threadId} has no view of its root`);
    const nextTurn = nextTurnOf(conversation);
    const decisions = confirmations.map((confirmation) =>
      toConfirmation(confirmation, views),
    );
    const rootDecisions = decisions.filter(
      (decision) => decision.agentId === threadId,
    );
    const [
      focusEntries,
      unavailableMentions,
      starredSeqs,
      closedReason,
      compactable,
      nextModel,
      grantedTools,
      cli,
    ] = await Promise.all([
      this.selection(threadId, ownerId, focusTools(rootDecisions)),
      this.mentions.unavailable(ownerId, mentionRefsOf(window.entries)),
      this.prompts.starredSeqs(threadId, ownerId, window.entries),
      training === undefined ? null : this.training.closedReason(training),
      this.compactable(threadId, task, training !== undefined),
      this.access.findModel(nextTurn.model),
      this.titledTools(conversation.grantedTools),
      this.cliAccess.view(conversation, installationId),
    ]);
    return {
      thread,
      projectId: owned.projectId,
      chat: {
        // A trainer's conversation is an ordinary one while it takes a message (trainer-continue KD-1).
        ...chatStatus({ root, task, training: closedReason !== null }),
        rootAgentId: threadId,
        ...nextTurn,
        // A trainer's failed turn is retried while its conversation takes one; the rights come with the answer.
        retryable: cli === null && closedReason === null && isRetryable(root),
        compactable:
          compactable &&
          (cli === null ||
            (cli.closed === null && this.cliAccess.isConnected(conversation))),
        waitReason: root.waitReason,
        // The root's last call after its last compaction: the compaction clears it (context-compaction KD-7).
        contextTokens: conversation.lastInputTokens,
        // The step's own rule, by the model of the next turn (chat-elements KD-5, Invariant 4).
        compactionThreshold:
          cli === null
            ? compactionThreshold(
                nextModel?.purpose === 'chat'
                  ? nextModel.contextWindowTokens
                  : null,
              )
            : null,
        cli,
        costUsd: Number(costUsd),
      },
      ...toWindowFields(window, query),
      pending: await shownPending(
        this.shownMessages,
        ownerId,
        toPending(messages, views, scripts, confirmations),
      ),
      decisions,
      agents: toAgentTree(views, threadId),
      scripts,
      focus: focusOf(
        focusEntries,
        rootDecisions,
        views.filter((view) => view.parentId === threadId),
      ),
      training: await this.viewTraining(threadId, ownerId, views, {
        training,
        closedReason,
      }),
      seenThroughSeq: owned.seenThroughSeq,
      trackerTask:
        tracked === undefined
          ? null
          : { id: tracked.task.id, title: tracked.task.title },
      unavailableMentions,
      starredSeqs,
      delayed: await shownDelayed(this.shownMessages, ownerId, delayed),
      grantedTools,
    };
  }

  /** The pairs with their tools' titles from the servers' stored lists. */
  private async titledTools(
    pairs: readonly ToolPair[],
  ): Promise<GrantedTool[]> {
    const displays = await this.registry.displays(pairs);
    return pairs.map((pair, index) => ({
      ...pair,
      title: displays[index].toolTitle ?? null,
    }));
  }

  /**
   * The view's `training`: the conversation's own training when its root is a trainer; otherwise the test run of the
   * latest trainer this chat started (`start_trainer`), with its summary, so the chat shows the run's card and its
   * «Test» panel (create-and-test design-trainer-dialog.md, KD-9).
   */
  private async viewTraining(
    threadId: string,
    ownerId: string,
    views: readonly AgentView[],
    own: {
      readonly training: TrainingRow | undefined;
      readonly closedReason: TrainerClosedReason | null;
    },
  ): Promise<ConversationTraining> {
    const trainer = views.findLast(
      (view) =>
        view.parentId === threadId &&
        view.origin?.builtinKey === TRAINER_BUILTIN_KEY,
    );
    const testRun =
      own.training === undefined && trainer !== undefined
        ? await this.training.ofConversation(trainer.agentId)
        : undefined;
    if (testRun === undefined || testRun.description === null)
      return this.training.conversationTraining(own.training, {
        agentId: threadId,
        run: null,
        closedReason: own.closedReason,
      });
    return this.training.conversationTraining(testRun, {
      agentId: threadId,
      run: await testRunSummaryOf(this.views, this.training, testRun, ownerId),
      closedReason: null,
    });
  }

  /**
   * The view's `compactable` (context-compaction KD-10): whether its tree works, the root's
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
      working: isWorking(facts),
      rootStatus: root.status,
      training,
      answered,
      delegating,
    });
  }

  /** The successful results of the root's named tools and the user's first message after each (live-feed KD-6). */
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

  /** The tools of a message with their records resolved; one record out of reach refuses them all. */
  private async resolvedTools(
    ownerId: string,
    choices: readonly ToolChoice[] = [],
  ): Promise<MessageTool[]> {
    const tools: MessageTool[] = [];
    // One after another: a send inside the caller's transaction shares its one client.
    for (const choice of choices)
      tools.push('id' in choice ? await this.chipOf(ownerId, choice) : choice);
    return tools;
  }

  /**
   * The chip of a chosen record: a skill of the user's list with any flag (plugins design-skills.md, KD-6),
   * or an agent his main chat may start (the one launch-set rule of `agents`). An invisible, another's
   * personal, a disabled agent, a record of another kind than the choice, a deleted or missing one and an id that is not a UUID (`resolve`
   * answers it without a query) answer alike: 404 RECORD_NOT_FOUND of the library.
   */
  private async chipOf(
    ownerId: string,
    { kind, id }: Extract<ToolChoice, { id: string }>,
  ): Promise<ChipRecord> {
    const resolved = await this.library.resolve(ownerId, id);
    if (
      resolved === null ||
      (resolved.kind === 'skill') !== (kind === 'skill') ||
      (resolved.kind !== 'skill' && !inRootLaunchSet(resolved))
    )
      throw httpError('RECORD_NOT_FOUND');
    return { id: resolved.id, kind: resolved.kind, name: resolved.name };
  }

  /** The owner's conversation; a malformed, missing or foreign id is `THREAD_NOT_FOUND`. */
  private owned(threadId: string, ownerId: string): Promise<RootSession> {
    return ownedRoot(this.conversationOps, threadId, ownerId);
  }

  /** The same for an operation the permanent conversation with the assistant does not take. */
  private ownedOrdinary(
    threadId: string,
    ownerId: string,
  ): Promise<RootSession> {
    return ownedOrdinaryRoot(this.conversationOps, threadId, ownerId);
  }
}
