import { z } from 'zod';

import { NotificationLevelSchema } from '../access/identity';
import { ProviderRefusalReasonSchema } from '../access/model-providers';
import { CliExecutorSchema, ToolRefusalReasonSchema } from '../agents/agents';

import { ItemPersonSchema, ItemThreadIdSchema } from './items';

/** Page size of GET /api/threads (user decision 2026-10-28). */
export const THREAD_PAGE_SIZE = 20;
/** Page size of GET /api/threads?filter=attention (attention-push AC-10.6). */
export const ATTENTION_PAGE_SIZE = 50;
/** Max length of a manually set thread title (FR-15). */
export const THREAD_TITLE_MAX_LENGTH = 200;
/** Max length of a generated thread title (AC-17.1). */
export const GENERATED_THREAD_TITLE_MAX_LENGTH = 80;

/** Thread id as it appears in /api/threads/:threadId and /chat/:threadId. */
export const ThreadIdSchema = z.string().min(1).max(255);

/**
 * A thread as shown in the sidebar and header. `title: null` = not titled yet ("New chat").
 * `forkable` — its root is a chat; `forkedFrom` — the source of a fork (`title: null` once deleted or untitled)
 * and the last inherited entry, `threadId: null` and `title: null` when the history came from an export file
 * (history-organisation KD-6); `forkCount` — its live forks (create-and-test design-fork.md);
 * `notificationLevel` — the conversation's own level, `null` — the user's default (live-feed KD-7).
 */
export const ThreadSummarySchema = z.object({
  id: ThreadIdSchema,
  title: z.string().min(1).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  forkable: z.boolean(),
  forkedFrom: z
    .object({
      threadId: ThreadIdSchema.nullable(),
      title: z.string().min(1).nullable(),
      throughSeq: z.number().int(),
    })
    .nullable(),
  forkCount: z.number().int().min(0),
  notificationLevel: NotificationLevelSchema.nullable(),
  /** The conversation is pinned (history-organisation design-server.md, «Сводка беседы»). */
  pinned: z.boolean(),
  /** The user's section of the conversation; on an archived one — the section it returns to. */
  sectionId: z.string().min(1).nullable(),
  /** When the conversation was archived; `null` — not in the archive. */
  archivedAt: z.iso.datetime().nullable(),
  /** The CLI the conversation is with; `null` — a conversation with a model. */
  executor: CliExecutorSchema.nullable(),
});
export type ThreadSummary = z.infer<typeof ThreadSummarySchema>;

/** Response of GET /api/threads/:threadId/forks: the live forks of the thread, newest first. */
export const ThreadForksResponseSchema = z.object({
  threads: z.array(ThreadSummarySchema),
});
export type ThreadForksResponse = z.infer<typeof ThreadForksResponseSchema>;

/** How many characters of a message an outline row carries (history-organisation DC-18). */
export const OUTLINE_TEXT_MAX_CHARS = 200;

/**
 * A row of the conversation outline (history-organisation design-server.md, «Строка оглавления»): a user's
 * message — the first entry, a later message, one a schedule or the tracker sent — or an answer of the main agent.
 * `text` — the first OUTLINE_TEXT_MAX_CHARS characters as stored, empty without text; `files` — the names of the
 * user's attachments in order, empty on an agent row.
 */
export const OutlineRowSchema = z.object({
  seq: z.number().int().positive(),
  author: z.enum(['user', 'agent']),
  text: z.string(),
  files: z.array(z.string().min(1)),
  at: z.iso.datetime(),
});
export type OutlineRow = z.infer<typeof OutlineRowSchema>;

/** Response of GET /api/threads/:threadId/outline: every row, by `seq` ascending. */
export const ThreadOutlineResponseSchema = z.object({
  rows: z.array(OutlineRowSchema),
});
export type ThreadOutlineResponse = z.infer<typeof ThreadOutlineResponseSchema>;

/** Query of a paged list. `cursor` is opaque: pass `nextCursor` of the previous page as is. */
export const PageQuerySchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

/**
 * Query of GET /api/threads: `filter=attention` — the notification centre (attention-push design-notification-centre.md,
 * KD-1): the conversations waiting for the user, with a new answer or failed, from every place and the archive.
 */
export const ThreadListQuerySchema = PageQuerySchema.extend({
  filter: z.literal('attention').optional(),
});
export type ThreadListQuery = z.infer<typeof ThreadListQuerySchema>;

/**
 * What a conversation of the list is doing (improvements design-server.md, «ConversationState»): a question
 * open in its tree, the root or an agent under it working, or the last answer / failure after the seen mark.
 */
export const ConversationStateSchema = z.enum([
  'waiting_for_you',
  'working',
  'new_answer',
  'failed',
]);
export type ConversationState = z.infer<typeof ConversationStateSchema>;

/**
 * A conversation of the list with what it is doing; `state: null` — read and idle. `answered` — the main agent has
 * answered in it: the root's history holds a `model_answer` without calls (history-organisation read-marks KD-4).
 * `titleSetByHand` — the user renamed it, and POST /api/threads/:threadId/title refuses it.
 */
export const ThreadListItemSchema = ThreadSummarySchema.extend({
  state: ConversationStateSchema.nullable(),
  /**
   * When the event that gave the state happened (attention-push KD-2): the last open question of the tree opened for
   * `waiting_for_you`, the main agent's last answer for `new_answer`, the last failure for `failed`; `null` otherwise.
   */
  stateAt: z.iso.datetime().nullable(),
  answered: z.boolean(),
  titleSetByHand: z.boolean(),
  /** The project of the conversation; `null` — outside projects. */
  projectId: z.uuid().nullable(),
});
export type ThreadListItem = z.infer<typeof ThreadListItemSchema>;

/** A user's section of the conversation list (POST /api/sections, PATCH /api/sections/:sectionId). */
export const SectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});
export type Section = z.infer<typeof SectionSchema>;

/** A section of the list: its conversations outside the archive, newest `updatedAt` first; empty for an empty one. */
export const ThreadListSectionSchema = SectionSchema.extend({
  threads: z.array(ThreadListItemSchema),
});
export type ThreadListSection = z.infer<typeof ThreadListSectionSchema>;

/** How many conversations of the notification centre each group holds, over every page (attention-push KD-1). */
export const AttentionCountsSchema = z.object({
  waitingForYou: z.number().int().min(0),
  newAnswer: z.number().int().min(0),
  failed: z.number().int().min(0),
});
export type AttentionCounts = z.infer<typeof AttentionCountsSchema>;

/**
 * Response of GET /api/threads (history-organisation design-server.md, KD-3): `threads` — a page of the dates groups,
 * newest `updatedAt` first, at most THREAD_PAGE_SIZE, without pinned, sectioned and archived conversations. Without a
 * cursor `pinned` holds every pinned conversation outside the archive, last pinned first, and `sections` every section
 * of the user in his order; with a cursor both are `null`; `counts` and `assistant` are `null`. The assistant's
 * conversation is in none of them.
 * With `filter=attention` (attention-push KD-1): `threads` — the conversations waiting for the user, with a new
 * answer, then failed, each group newest `stateAt` first, at most ATTENTION_PAGE_SIZE; `pinned` and `sections` are
 * `null`, `counts` counts each group over every page, and `assistant` is the state of the assistant's conversation,
 * whichever page its row is on.
 */
export const ThreadListResponseSchema = z
  .object({
    threads: z.array(ThreadListItemSchema).max(ATTENTION_PAGE_SIZE),
    pinned: z.array(ThreadListItemSchema).nullable(),
    sections: z.array(ThreadListSectionSchema).nullable(),
    nextCursor: z.string().min(1).nullable(),
    counts: AttentionCountsSchema.nullable(),
    /** The state of the user's assistant conversation; `null` — read, idle or not begun. */
    assistant: ConversationStateSchema.nullable(),
  })
  .refine(
    (page) => page.counts !== null || page.threads.length <= THREAD_PAGE_SIZE,
    { message: `Too big: expected at most ${THREAD_PAGE_SIZE} threads` },
  );
export type ThreadListResponse = z.infer<typeof ThreadListResponseSchema>;

/**
 * Response of GET /api/archive (history-organisation design-server.md, KD-3): the user's archived conversations,
 * last archived first, at most THREAD_PAGE_SIZE, without a state; `nextCursor` as of GET /api/threads.
 */
export const ArchiveResponseSchema = z.object({
  threads: z.array(ThreadSummarySchema).max(THREAD_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type ArchiveResponse = z.infer<typeof ArchiveResponseSchema>;

/** Page size of GET /api/search (conversation-search design). */
export const SEARCH_PAGE_SIZE = 20;

/**
 * Query of GET /api/search: `q` is 2–200 characters after trimming; `cursor` is the previous page's `nextCursor`;
 * `archived=true` — only the matches of archived conversations (history-organisation KD-3); `threadId` — only the
 * title of this root conversation and the history of its root agent, an id that names none of the user's live
 * conversations gives an empty page (chat-elements KD-6).
 */
export const ConversationSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(200),
  cursor: PageQuerySchema.shape.cursor,
  archived: z.literal('true').optional(),
  threadId: ThreadIdSchema.optional(),
});
export type ConversationSearchQuery = z.infer<
  typeof ConversationSearchQuerySchema
>;

/** A text with the ranges of the found words: `start`/`end` in JS string units, ascending, not overlapping. */
export const MarkedTextSchema = z.object({
  text: z.string(),
  marks: z.array(
    z.object({ start: z.number().int().min(0), end: z.number().int().min(0) }),
  ),
});
export type MarkedText = z.infer<typeof MarkedTextSchema>;

/** Where a match was found: the conversation title, a message or a tool result. */
export const MatchPlaceSchema = z.enum(['title', 'message', 'tool_result']);

/**
 * One found place. `threadId`/`title` — the user's conversation (the tree root); `agent` — the
 * sub-agent it was found at, `null` in the user's conversation or in the title; `tool` and `callId`
 * only for `tool_result`; `seq` — the history entry of a `message` or the `tool_result` entry of a result (live-feed
 * KD-5), `null` for `title`; `titleMarks` only for `title`, `snippet` for the rest; `archivedAt` — when the
 * conversation was archived, `null` outside the archive (history-organisation KD-3).
 */
export const ConversationMatchSchema = z.object({
  threadId: ThreadIdSchema,
  title: z.string().min(1).nullable(),
  at: z.iso.datetime(),
  place: MatchPlaceSchema,
  agent: z.object({ agentId: z.string().min(1), name: z.string() }).nullable(),
  tool: z.string().min(1).nullable(),
  seq: z.number().int().nullable(),
  callId: z.string().min(1).nullable(),
  titleMarks: MarkedTextSchema.shape.marks,
  snippet: MarkedTextSchema.nullable(),
  archivedAt: z.iso.datetime().nullable(),
  /** The project of the conversation; `null` — outside projects. */
  projectId: z.uuid().nullable(),
});
export type ConversationMatch = z.infer<typeof ConversationMatchSchema>;

/** Response of GET /api/search: newest first, at most SEARCH_PAGE_SIZE matches. */
export const ConversationSearchResponseSchema = z.object({
  matches: z.array(ConversationMatchSchema).max(SEARCH_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type ConversationSearchResponse = z.infer<
  typeof ConversationSearchResponseSchema
>;

/**
 * Query of GET /api/prompts (composer-context design-server.md, Contract Definitions): `q` — the search words, up to
 * 200 characters, blank after trimming — as without it; `threadId` — only this conversation; `cursor` — the previous
 * page's `nextCursor`.
 */
export const PromptHistoryQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  threadId: ThreadIdSchema.optional(),
  cursor: PageQuerySchema.shape.cursor,
});
export type PromptHistoryQuery = z.infer<typeof PromptHistoryQuerySchema>;

/**
 * One sent text («Строка истории»): `marks` — the found words of `q` in `text`, empty without `q`; `threadId` and
 * `seq` — its last message, which a star is put on and taken off by; `threadTitle` — that conversation's title, `''`
 * until one is written; `sentAt` — when that message was sent; `starred` — the text is starred.
 */
export const PromptHistoryRowSchema = z.object({
  text: z.string().min(1),
  marks: MarkedTextSchema.shape.marks,
  threadId: ThreadIdSchema,
  seq: z.number().int().nonnegative(),
  threadTitle: z.string(),
  sentAt: z.iso.datetime(),
  starred: z.boolean(),
});
export type PromptHistoryRow = z.infer<typeof PromptHistoryRowSchema>;

/** Response of GET /api/prompts: starred first, newest first within each group, at most SEARCH_PAGE_SIZE rows. */
export const PromptHistoryResponseSchema = z.object({
  prompts: z.array(PromptHistoryRowSchema).max(SEARCH_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type PromptHistoryResponse = z.infer<typeof PromptHistoryResponseSchema>;

/** A title a user gives: surrounding whitespace is trimmed before the length check. */
export const ThreadTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(THREAD_TITLE_MAX_LENGTH);

/** Body of PATCH /api/threads/:threadId. */
export const RenameThreadRequestSchema = z.object({
  title: ThreadTitleSchema,
});
export type RenameThreadRequest = z.infer<typeof RenameThreadRequestSchema>;

/**
 * Body of PUT /api/threads/:threadId/seen: the last history entry of the root the web has shown; without it — the
 * root's last entry (history-organisation read-marks KD-1). The mark never goes down, and a number past the last entry
 * becomes the last entry.
 */
export const MarkSeenRequestSchema = z.object({
  throughSeq: z.number().int().min(0).optional(),
});
export type MarkSeenRequest = z.infer<typeof MarkSeenRequestSchema>;

/** Body of PUT /api/threads/:threadId/notification-level: the conversation's level, `null` — as the default. */
export const ThreadNotificationLevelRequestSchema = z.object({
  level: NotificationLevelSchema.nullable(),
});
export type ThreadNotificationLevelRequest = z.infer<
  typeof ThreadNotificationLevelRequestSchema
>;

/**
 * Body of PUT /api/threads/:threadId/place: pinned (now, out of its section), in the user's section (unpinned) or
 * in the dates groups. The archive mark is not touched.
 */
export const ThreadPlaceRequestSchema = z.discriminatedUnion('place', [
  z.object({ place: z.literal('pinned') }),
  z.object({
    place: z.literal('section'),
    sectionId: z.string().min(1).max(255),
  }),
  z.object({ place: z.literal('dates') }),
]);
export type ThreadPlaceRequest = z.infer<typeof ThreadPlaceRequestSchema>;

/** Body of PUT /api/threads/:threadId/archived: `true` archives now, `false` takes it out; the place stays. */
export const ThreadArchivedRequestSchema = z.object({
  archived: z.boolean(),
});
export type ThreadArchivedRequest = z.infer<typeof ThreadArchivedRequestSchema>;

/** Body of POST /api/sections and PATCH /api/sections/:sectionId: the name after trimming, as a conversation title. */
export const SectionNameRequestSchema = z.object({
  name: ThreadTitleSchema,
});
export type SectionNameRequest = z.infer<typeof SectionNameRequestSchema>;

/**
 * Body of PUT /api/sections/order: section ids in the new order. The listed sections of the user go first in this
 * order, the rest after them in their former order; another's and unknown ids are skipped.
 */
export const SectionOrderRequestSchema = z.object({
  sectionIds: z.array(z.string().min(1).max(255)),
});
export type SectionOrderRequest = z.infer<typeof SectionOrderRequestSchema>;

/** Machine-readable error codes of the threads API. */
export const ThreadsErrorCodeSchema = z.enum([
  'THREAD_NOT_FOUND',
  'VALIDATION_FAILED',
  'INVALID_CURSOR',
  'AGENT_NOT_FOUND',
  'RUN_NOT_FOUND',
  'DECISION_NOT_FOUND',
  'DOCUMENT_NOT_FOUND',
  'DOCUMENT_VERSION_CONFLICT',
  'DOCUMENT_READ_ONLY',
  'PROPOSAL_NOT_FOUND',
  'PROPOSAL_CHANGED',
  'ITEM_FORBIDDEN',
  'COMMENT_NOT_FOUND',
  'COMMENT_CLOSED',
  'INVALID_ARGUMENTS',
  'NOT_FINISHED',
  'PARENT_FINISHED',
  'START_REFUSED',
  'FORK_REFUSED',
  'MODEL_REFUSED',
  'RETRY_NOT_AVAILABLE',
  'COMPACT_NOT_AVAILABLE',
  'FILE_NOT_FOUND',
  'FILE_TOO_LARGE',
  'MESSAGE_NOT_FOUND',
  'DELAYED_NOT_FOUND',
  'SEND_AT_PASSED',
  'SECTION_NOT_FOUND',
  'PROJECT_NOT_FOUND',
  'ASSISTANT_CONVERSATION',
  'EXPORT_TOO_LARGE',
  'IMPORT_INVALID',
  'IMPORT_FILE_TOO_LARGE',
  'TITLE_NOT_GENERATED',
  'TITLE_SET_BY_HAND',
  'MCP_APP_REFUSED',
  'MCP_APP_FAILED',
]);
export type ThreadsErrorCode = z.infer<typeof ThreadsErrorCodeSchema>;

/** Why a conversation cannot be forked now (create-and-test design-fork.md, KD-4), in the order checked. */
export const ForkRefusalReasonSchema = z.enum([
  'not_a_chat',
  'awaiting_confirmation',
  'answering',
  'tasks_running',
]);
export type ForkRefusalReason = z.infer<typeof ForkRefusalReasonSchema>;

/**
 * Error body produced by NestJS HttpException. `errorCode` is set by the API;
 * `reason` is the machine-readable cause where an operation names one.
 */
export const ApiErrorSchema = z.object({
  statusCode: z.number().int(),
  message: z.union([z.string(), z.array(z.string())]),
  error: z.string().optional(),
  errorCode: z.string().optional(),
  reason: z.string().optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/**
 * 422 EXPORT_TOO_LARGE of GET /api/threads/:threadId/export: the export file would be larger than the limit
 * `limitMb`, in megabytes.
 */
export const ExportTooLargeErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('EXPORT_TOO_LARGE'),
  limitMb: z.number().int().positive(),
});
export type ExportTooLargeError = z.infer<typeof ExportTooLargeErrorSchema>;

/** The longest mark the web adds to an imported conversation's title, in characters after trimming. */
export const IMPORT_TITLE_SUFFIX_MAX_LENGTH = 40;

/**
 * The text field `titleSuffix` of POST /api/threads/import (history-organisation KD-6): the mark added to the
 * source's title in the user's language, 1 to 40 characters after trimming.
 */
export const ImportTitleSuffixSchema = z
  .string()
  .trim()
  .min(1)
  .max(IMPORT_TITLE_SUFFIX_MAX_LENGTH);

/**
 * 413 IMPORT_FILE_TOO_LARGE of POST /api/threads/import: a file inside the export file is larger than the current
 * limit `limitMb` of a conversation file; `fileName` names the first such file.
 */
export const ImportFileTooLargeErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('IMPORT_FILE_TOO_LARGE'),
  fileName: z.string().min(1),
  limitMb: z.number().int().positive(),
});
export type ImportFileTooLargeError = z.infer<
  typeof ImportFileTooLargeErrorSchema
>;

/**
 * 409 START_REFUSED of the first message and of a restart: the start procedure refused the record.
 * `model` is the refused model on a model or provider refusal, otherwise `null` (also on
 * `model_not_configured`: no default chat model is chosen).
 */
export const StartRefusedErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('START_REFUSED'),
  reason: ToolRefusalReasonSchema.extract([
    'record_unavailable',
    'model_not_connected',
    'model_not_allowed',
    'model_not_configured',
    'model_disabled',
    'tools_not_supported',
    ...ProviderRefusalReasonSchema.options,
  ]),
  model: z.string().min(1).nullable(),
});
export type StartRefusedError = z.infer<typeof StartRefusedErrorSchema>;

export const NOTEPAD_CREATE_TOOL = 'notepad_create';
export const NOTEPAD_APPEND_TOOL = 'notepad_append';
export const NOTEPAD_REPLACE_TOOL = 'notepad_replace';
export const NOTEPAD_READ_TOOL = 'notepad_read';
export const NOTEPAD_LIST_TOOL = 'notepad_list';
/** The notepad tool of past documents: the deep agent's only, never a subagent's (KD-3). */
export const NOTEPAD_PAST_TOOL = 'notepad_past';

/**
 * The first line of a notepad write's answer (document-coediting KD-7): the web builds a document's card in the
 * feed from it.
 */
export function documentLine(document: {
  readonly id: number;
  readonly title: string;
}): string {
  return `Document ${document.id}: ${document.title}`;
}

const DOCUMENT_LINE = /^Document (\d+): (.*)/;

/** The document a notepad answer names in its first line; null — the answer names none. */
export function parseDocumentLine(
  answer: string,
): { readonly id: number; readonly title: string } | null {
  const match = DOCUMENT_LINE.exec(answer);
  if (match === null) return null;
  return { id: Number(match[1]), title: match[2] ?? '' };
}

/** Model tools of a deep agent run's notepad (self-learning design-notepad.md KD-2). */
export const NOTEPAD_TOOLS = [
  NOTEPAD_CREATE_TOOL,
  NOTEPAD_APPEND_TOOL,
  NOTEPAD_REPLACE_TOOL,
  NOTEPAD_READ_TOOL,
  NOTEPAD_LIST_TOOL,
  NOTEPAD_PAST_TOOL,
] as const;

/** The longest document, in characters (KD-5). */
export const DOCUMENT_MAX_CHARS = 200_000;

export const DocumentIdSchema = z.int32().positive();

/** The number of a version of a document, from 1 without gaps (document-coediting KD-1). */
export const DocumentVersionNumberSchema = z.int32().positive();

/** What a version of a document did to its saved text (document-coediting KD-1). */
export const DocumentVersionKindSchema = z.enum([
  'created',
  'changed',
  'accepted',
  'reverted',
]);
export type DocumentVersionKind = z.infer<typeof DocumentVersionKindSchema>;

/** The report document named in a finished deep agent's result and in its `child_report`. */
export const DocumentRefSchema = z.object({
  id: DocumentIdSchema,
  title: z.string(),
});

/** The pending proposal of an agent on a document (document-coediting KD-3). */
export const DocumentProposalSchema = z.object({
  /** Name of the agent that changed the proposal last. */
  writer: z.string(),
  /** The time of its last change. */
  at: z.iso.datetime(),
  /** The user saved or reverted a version after the proposal appeared: the current version is newer than its base. */
  afterSave: z.boolean(),
});

/** A document in the lists of a conversation (GET /api/threads/:threadId/documents). */
export const DocumentSummarySchema = z.object({
  id: DocumentIdSchema,
  /** The conversation the document belongs to: a deep agent's run, or the conversation's root for the chat agent's. */
  agentId: z.string().min(1),
  title: z.string(),
  description: z.string(),
  report: z.boolean(),
  /** The number of the current version; the web sends it back as `expectedVersion`. */
  version: DocumentVersionNumberSchema,
  /** Name of the agent that wrote the current version's text; null — a person wrote it. */
  writer: z.string().nullable(),
  /** Name, or else email, of the person who saved, reverted or accepted the current version; null — the agent wrote it itself. */
  person: z.string().nullable(),
  /** The length of the saved text. */
  chars: z.number().int().nonnegative(),
  /** The deep agent's run is still working; always false for a document of the conversation's root (KD-7). */
  writing: z.boolean(),
  /** The time of the current version. */
  updatedAt: z.iso.datetime(),
  /** The pending proposal; null — none. */
  proposal: DocumentProposalSchema.nullable(),
});
export type DocumentSummary = z.infer<typeof DocumentSummarySchema>;

/** What anyone who may open a document gets: the saved text and nothing about versions, proposals or the conversation. */
const readerFields = {
  ...DocumentSummarySchema.pick({
    id: true,
    title: true,
    description: true,
    report: true,
    chars: true,
    writing: true,
    updatedAt: true,
  }).shape,
  /** The saved text. */
  text: z.string(),
  owner: ItemPersonSchema,
};

/** What a document's editor gets besides. */
const editorFields = {
  ...DocumentSummarySchema.pick({
    version: true,
    writer: true,
    person: true,
    proposal: true,
  }).shape,
  /** The whole text of the pending proposal; null — none. */
  proposalText: z.string().nullable(),
};

/** Response of GET /api/documents/:documentId: the document as the viewer's access shows it. */
export const DocumentSchema = z.discriminatedUnion('access', [
  z.object({ ...readerFields, access: z.enum(['view', 'comment']) }),
  z.object({ ...readerFields, ...editorFields, access: z.literal('edit') }),
  z.object({
    ...readerFields,
    ...editorFields,
    access: z.literal('owner'),
    /** `null` — the conversation's project is closed to the owner. */
    agentId: DocumentSummarySchema.shape.agentId.nullable(),
    threadId: ItemThreadIdSchema,
    /** The document's conversation takes no changes: the writing routes answer DOCUMENT_READ_ONLY. */
    readOnly: z.boolean(),
  }),
]);
export type Document = z.infer<typeof DocumentSchema>;

/** `proposal.at` of the document the user saw; another time now is 409 PROPOSAL_CHANGED. */
const ExpectedProposalAtSchema = z.iso.datetime();

/** Body of PUT /api/documents/:documentId: the user's text as a new version. */
export const SaveDocumentBodySchema = z.strictObject({
  text: z.string().max(DOCUMENT_MAX_CHARS),
  /** The current version the user edited. */
  expectedVersion: DocumentVersionNumberSchema,
  /** The save also removes this proposal: the user took the chosen changes of it. */
  expectedProposalAt: ExpectedProposalAtSchema.optional(),
});
export type SaveDocumentBody = z.infer<typeof SaveDocumentBodySchema>;

/** Body of POST /api/documents/:documentId/proposal/accept. */
export const AcceptProposalBodySchema = z.strictObject({
  /** The current version the user saw. */
  expectedVersion: DocumentVersionNumberSchema,
  expectedProposalAt: ExpectedProposalAtSchema,
});
export type AcceptProposalBody = z.infer<typeof AcceptProposalBodySchema>;

/** Body of POST /api/documents/:documentId/proposal/reject. */
export const RejectProposalBodySchema = z.strictObject({
  expectedProposalAt: ExpectedProposalAtSchema,
});
export type RejectProposalBody = z.infer<typeof RejectProposalBodySchema>;

/** Body of POST /api/documents/:documentId/revert. */
export const RevertDocumentBodySchema = z.strictObject({
  /** The version whose text comes back. */
  version: DocumentVersionNumberSchema,
  /** The current version the user saw. */
  expectedVersion: DocumentVersionNumberSchema,
});
export type RevertDocumentBody = z.infer<typeof RevertDocumentBodySchema>;

/** A version of a document in its list, without its text. */
export const DocumentVersionSummarySchema = z.object({
  version: DocumentVersionNumberSchema,
  kind: DocumentVersionKindSchema,
  /** Name of the agent that wrote the version's text; null — a person wrote it. */
  writer: z.string().nullable(),
  /** Name, or else email, of the person who saved, reverted or accepted the version; null — the agent wrote it itself. */
  person: z.string().nullable(),
  at: z.iso.datetime(),
  /** The version a `reverted` one brought back; null for every other kind. */
  revertedFrom: DocumentVersionNumberSchema.nullable(),
});
export type DocumentVersionSummary = z.infer<
  typeof DocumentVersionSummarySchema
>;

/** Response of GET /api/documents/:documentId/versions/:version: one version with its text. */
export const DocumentVersionSchema = DocumentVersionSummarySchema.extend({
  text: z.string(),
});
export type DocumentVersion = z.infer<typeof DocumentVersionSchema>;

/** Response of GET /api/documents/:documentId/versions: the versions, newest first. */
export const DocumentVersionsViewSchema = z.object({
  versions: z.array(DocumentVersionSummarySchema),
});
export type DocumentVersionsView = z.infer<typeof DocumentVersionsViewSchema>;

/** Response of GET /api/threads/:threadId/documents: documents of every run, most recently changed first. */
export const ThreadDocumentsViewSchema = z.object({
  documents: z.array(DocumentSummarySchema),
});
export type ThreadDocumentsView = z.infer<typeof ThreadDocumentsViewSchema>;
