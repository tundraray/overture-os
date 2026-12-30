import { Inject, Injectable } from '@nestjs/common';

import {
  assistantNameOf,
  ConversationFiles,
  ConversationOperations,
  toRootSession,
  ViewOperations,
  type AgentHistoryEntry,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  ASSISTANT_TASK_TYPE,
  distinctMentionRefs,
  HISTORY_PAGE_SIZE,
  MEGABYTE,
  MENTION_OPTIONS_MAX,
  mentionedRootOf,
  TrackerTaskStatusSchema,
  type FileSummary,
  type Mention,
  type MentionOptionsQuery,
  type MentionOptionsResponse,
  type MentionRef,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  DocumentsRepository,
  IdentityUsersRepository,
  TrackerTasksRepository,
} from '@overture-os/db';

import { documentNumber } from '../../common/document-number';
import { ASSISTANT_NAMES } from '../../i18n/texts';
import { lastTaskComments, taskText } from '../task-text';

import { conversationSnapshot } from './mention-rules';
import { storedSnapshot } from './stored-snapshot';

/** The mentioned as its owner sees it now: its title and its text. */
interface Mentioned {
  readonly title: string;
  readonly text: string;
}

/** The mentions of a message with their snapshots, and the files of the snapshots too long for the entry. */
export interface MentionSnapshots {
  readonly mentions: Mention[];
  readonly files: FileSummary[];
}

/**
 * The snapshots of a message's mentions (composer-context KD-1, KD-2): each read only after the owner check — a
 * conversation is the owner's live root, a document is in the tree of such a root, a task is the owner's own.
 * Another's, a deleted and a missing one are alike: a mention without a title or a snapshot (AC-01.7, NFR-01). It
 * opens no transaction: the send's joins its writes.
 */
@Injectable()
export class MentionsService {
  private readonly logger: Logger;

  constructor(
    @Inject(ViewOperations) private readonly views: ViewOperations,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    @Inject(DocumentsRepository)
    private readonly documents: DocumentsRepository,
    @Inject(TrackerTasksRepository)
    private readonly trackerTasks: TrackerTasksRepository,
    private readonly users: IdentityUsersRepository,
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.mentions' });
  }

  /**
   * The mentions of the references in their order: a snapshot of at most `MENTION_INLINE_MAX_CHARS` in the entry, a
   * longer one written as the owner's conversation file named by UXRD MC-5 (DC-1, DC-2).
   */
  async snapshots(
    ownerId: string,
    refs: readonly MentionRef[],
  ): Promise<MentionSnapshots> {
    const mentions: Mention[] = [];
    const files: FileSummary[] = [];
    const maxFileBytes =
      refs.length === 0 ? 0 : (await this.files.maxFileMb()) * MEGABYTE;
    for (const ref of refs) {
      const mentioned = await this.read(ownerId, ref);
      if (mentioned === undefined) {
        mentions.push({ ...ref, title: null, text: null, fileId: null });
        this.logger.info('mention unavailable', { ownerId, ref });
        continue;
      }
      const file = await storedSnapshot(this.files, {
        ownerId,
        kind: ref.kind,
        title: mentioned.title,
        text: mentioned.text,
        maxFileBytes,
        snapshotOf: { mentionedRootId: mentionedRootOf(ref) },
      });
      if (file !== undefined) files.push(file);
      mentions.push({
        ...ref,
        title: mentioned.title,
        text: file === undefined ? mentioned.text : null,
        fileId: file?.id ?? null,
      });
      // The snapshot's text never goes to the log (Security Considerations).
      this.logger.info('mention snapshot', {
        ownerId,
        ref,
        length: mentioned.text.length,
        fileId: file?.id ?? null,
      });
    }
    return { mentions, files };
  }

  /**
   * The mention options of the owner (DC-6): his live conversations but `threadId`, the documents of their trees and
   * his tasks of any status, whose title contains `q` (all of them without it), at most `MENTION_OPTIONS_MAX` a
   * group, recently changed first. The assistant's conversation is found by the assistant's name.
   */
  async options(
    ownerId: string,
    query: MentionOptionsQuery,
  ): Promise<MentionOptionsResponse> {
    const titleFragment = query.q === '' ? undefined : query.q;
    const filter = titleFragment === undefined ? {} : { titleFragment };
    const [roots, documents, tasks] = await Promise.all([
      // One more: the current conversation may be among them.
      this.conversations.roots(ownerId, {
        limit: MENTION_OPTIONS_MAX + 1,
        ...(titleFragment === undefined
          ? {}
          : {
              named: {
                fragment: titleFragment,
                assistantName: await this.assistantName(ownerId),
              },
            }),
      }),
      this.documents.listOwned({
        ownerId,
        limit: MENTION_OPTIONS_MAX,
        ...filter,
      }),
      this.trackerTasks.listByTitle({
        ownerId,
        limit: MENTION_OPTIONS_MAX,
        ...filter,
      }),
    ]);
    return {
      conversations: roots
        .map(toRootSession)
        .filter((root) => root.rootId !== query.threadId)
        .slice(0, MENTION_OPTIONS_MAX)
        .map((root) => ({
          id: root.rootId,
          title: root.title || null,
          updatedAt: root.updatedAt.toISOString(),
        })),
      documents: documents.map((row) => ({
        id: String(row.id),
        threadId: row.rootId,
        title: row.title,
        threadTitle: row.rootTitle || null,
        updatedAt: row.updatedAt.toISOString(),
      })),
      tasks: tasks.map((row) => ({
        id: row.id,
        title: row.title,
        status: TrackerTaskStatusSchema.parse(row.status),
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  }

  /** The references among these the owner cannot open now, each once (DC-5). */
  async unavailable(
    ownerId: string,
    refs: readonly MentionRef[],
  ): Promise<MentionRef[]> {
    const distinct = distinctMentionRefs(refs);
    const open = await Promise.all(
      distinct.map((ref) => this.opens(ownerId, ref)),
    );
    return distinct.filter((_, index) => !open[index]);
  }

  /**
   * Whether the owner can open the mentioned now: the owner check alone, no snapshot built. Another's, a deleted and
   * a missing one are alike: `false`.
   */
  private async opens(ownerId: string, ref: MentionRef): Promise<boolean> {
    switch (ref.kind) {
      case 'conversation':
        return (await this.conversationOps.root(ref.id, ownerId)) !== undefined;
      case 'document':
        return (
          (await this.documentRow(ownerId, ref.threadId, ref.id)) !== undefined
        );
      case 'task':
        return (
          (await this.trackerTasks.findOwned(ref.id, ownerId)) !== undefined
        );
    }
  }

  /** The mentioned and its text, or `undefined` when the owner cannot open it. */
  private read(
    ownerId: string,
    ref: MentionRef,
  ): Promise<Mentioned | undefined> {
    switch (ref.kind) {
      case 'conversation':
        return this.conversation(ownerId, ref.id);
      case 'document':
        return this.document(ownerId, ref.threadId, ref.id);
      case 'task':
        return this.task(ownerId, ref.id);
    }
  }

  private async conversation(
    ownerId: string,
    threadId: string,
  ): Promise<Mentioned | undefined> {
    const root = await this.conversationOps.root(threadId, ownerId);
    if (root === undefined) return undefined;
    const entries: AgentHistoryEntry[] = [];
    for (;;) {
      const page = await this.views.history({
        agentId: threadId,
        ownerId,
        afterSeq: entries.at(-1)?.seq ?? 0,
        limit: HISTORY_PAGE_SIZE,
      });
      entries.push(...page);
      if (page.length < HISTORY_PAGE_SIZE) break;
    }
    return {
      title:
        root.type === ASSISTANT_TASK_TYPE
          ? await this.assistantName(ownerId)
          : root.title,
      text: conversationSnapshot(entries),
    };
  }

  private async assistantName(ownerId: string): Promise<string> {
    const user = await this.users.findById(ownerId);
    if (user === undefined) throw new Error(`User ${ownerId} has no row`);
    return assistantNameOf(user, ASSISTANT_NAMES);
  }

  private async document(
    ownerId: string,
    threadId: string,
    documentId: string,
  ): Promise<Mentioned | undefined> {
    const row = await this.documentRow(ownerId, threadId, documentId);
    return row === undefined ? undefined : { title: row.title, text: row.text };
  }

  /** The document when it is in the tree of the owner's live root. */
  private async documentRow(
    ownerId: string,
    threadId: string,
    documentId: string,
  ) {
    // The rows are bound to the tree only, so the root is checked first.
    if ((await this.conversationOps.root(threadId, ownerId)) === undefined)
      return undefined;
    const id = documentNumber(documentId);
    return id === undefined
      ? undefined
      : this.documents.findInNotepad({ rootId: threadId }, id);
  }

  private async task(
    ownerId: string,
    taskId: string,
  ): Promise<Mentioned | undefined> {
    const row = await this.trackerTasks.findOwned(taskId, ownerId);
    if (row === undefined) return undefined;
    const parent =
      row.parentId === null
        ? undefined
        : await this.trackerTasks.findOwned(row.parentId, ownerId);
    const subtasks = await this.trackerTasks.subtasks(taskId, ownerId);
    const events = await this.trackerTasks.events(taskId);
    const links = await this.trackerTasks.links([taskId]);
    return {
      title: row.title,
      text: taskText({
        language: 'en',
        title: row.title,
        description: row.description,
        status: row.status,
        priority: row.priority,
        dueDate: row.dueDate,
        labels: row.labels,
        parent: parent ?? null,
        subtasks: subtasks.map((subtask) => subtask.task),
        comments: lastTaskComments(events, links),
      }),
    };
  }
}
