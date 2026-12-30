import { Inject, Injectable } from '@nestjs/common';

import {
  CONVERSATION_TASK_TYPES,
  FileKindSchema,
  parseSettingsValue,
  type FileKind,
  type FileSummary,
  type ThreadFile,
} from '@overture-os/contracts';
import {
  FilesRepository,
  SettingsRepository,
  type NewFileRow,
} from '@overture-os/db';

import { History, type NewHistoryEntry } from '../session/history';
import { Sessions } from '../session/sessions';

import { agentFiles, givenFiles } from './agent-files';
import {
  exceedsFileLimit,
  savedFileMediaType,
  signedFileName,
  uploadedFileType,
} from './file-rules';

/** What a snapshot file holds: the open document, or a mention of the root conversation or of its document. */
export type SnapshotOf = Pick<NewFileRow, 'openDocument' | 'mentionedRootId'>;

/** A user's upload as the route received it, or a snapshot the platform makes of what his message refers to. */
export interface FileUpload {
  readonly ownerId: string;
  readonly name: string;
  readonly bytes: Buffer;
  /** The type the browser declared for the part; absent or empty when it declared none. */
  readonly declaredType: string | undefined;
  readonly snapshotOf?: SnapshotOf;
}

/**
 * A file of an export file the import writes (history-organisation KD-6): its new id, chosen before the transaction so
 * the entries can refer to it; `addedBy` — the new root when an agent saved it; `declaredType` — the type the export
 * file names, taken only where the bytes decide nothing, as an upload's declared type.
 */
export interface FileImport {
  readonly id: string;
  readonly ownerId: string;
  readonly addedBy: string | null;
  /** The root conversation whose mention's snapshot it holds; `null` — it holds none. */
  readonly mentionedRootId: string | null;
  readonly name: string;
  readonly bytes: Buffer;
  readonly declaredType: string;
  readonly createdAt: Date;
}

/** A text file an agent saves (`save_file`): its owner is the task's owner, the agent added it. */
export interface FileSave {
  readonly ownerId: string;
  readonly agentId: string;
  readonly name: string;
  readonly content: string;
}

/**
 * Bytes an agent's call brought, saved as a file (chat-elements KD-3): `baseName` gets the extension of the type the
 * bytes' signature names; `declaredType` — the type the source named, taken only where the bytes decide nothing.
 */
export interface BytesSave {
  readonly ownerId: string;
  readonly agentId: string;
  readonly baseName: string;
  readonly bytes: Buffer;
  readonly declaredType: string;
}

/** The text of one of the agent's files, or why there is none: not among its files, or not a text. */
export type AgentText =
  | { readonly kind: 'text'; readonly file: FileSummary; readonly text: string }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_text'; readonly file: FileSummary };

/** The outcome of a write: the file, or it is larger than the limit read for this write. */
export type FileWrite =
  | { readonly kind: 'written'; readonly file: FileSummary }
  | { readonly kind: 'too_large'; readonly limitMb: number };

const summaryOf = (row: {
  id: string;
  name: string;
  mediaType: string;
  kind: string;
  size: number;
}): FileSummary => ({
  id: row.id,
  name: row.name,
  mediaType: row.mediaType,
  kind: FileKindSchema.parse(row.kind),
  size: row.size,
});

/** Who saved a file of the list: the agent's conversation, its run name and whether it is the main agent; null for an upload. */
function addedByOf(row: {
  addedBy: string | null;
  addedByName: string | null;
  addedByType: string | null;
}): ThreadFile['addedBy'] {
  if (row.addedBy === null) return null;
  if (row.addedByName === null)
    throw new Error(`conversation ${row.addedBy} of a saved file is missing`);
  return {
    agentId: row.addedBy,
    name: row.addedByName,
    chat:
      row.addedByType !== null &&
      CONVERSATION_TASK_TYPES.includes(row.addedByType),
  };
}

/** A row of the tree's files as the list shows it. */
function threadFileOf(
  row: Parameters<typeof summaryOf>[0] &
    Parameters<typeof addedByOf>[0] & { readonly createdAt: Date },
): ThreadFile {
  return {
    ...summaryOf(row),
    createdAt: row.createdAt.toISOString(),
    addedBy: addedByOf(row),
  };
}

/**
 * The one service of conversation files (conversation-files design-server.md, KD-1, KD-3, KD-4): the write with its
 * kind and the limit of `file_settings`, read on every write, and the files of a conversation tree. It opens no
 * transaction; routes call it as is, tools in the step's commit.
 */
@Injectable()
export class ConversationFiles {
  constructor(
    @Inject(FilesRepository) private readonly rows: FilesRepository,
    @Inject(SettingsRepository) private readonly settings: SettingsRepository,
    @Inject(History) private readonly history: History,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}

  /** The limit of one file now, in megabytes. */
  async maxFileMb(): Promise<number> {
    const row = await this.settings.read('file_settings');
    return parseSettingsValue('file_settings', row.value).maxFileMb;
  }

  /**
   * Writes a user's upload: its kind by the bytes, its owner the user, nobody's agent added it. The route
   * has cut the body at the limit read for this request.
   */
  async upload({
    ownerId,
    name,
    bytes,
    declaredType,
    snapshotOf,
  }: FileUpload): Promise<FileSummary> {
    const row = await this.rows.insert({
      ...snapshotOf,
      ownerId,
      addedBy: null,
      name,
      ...uploadedFileType(bytes, declaredType),
      size: bytes.byteLength,
      bytes,
    });
    return summaryOf(row);
  }

  /** Writes a file of an export file: its kind and type by the bytes, as an upload's (KD-6). */
  async importFile({ bytes, declaredType, ...row }: FileImport): Promise<void> {
    await this.rows.insert({
      ...row,
      ...uploadedFileType(bytes, declaredType),
      size: bytes.byteLength,
      bytes,
    });
  }

  /**
   * Writes a text an agent saves (KD-5, AC-04.1–AC-04.4): its UTF-8 bytes against the limit read now, kind `text`,
   * media type by the name's extension; a second save under the same name is a second file.
   */
  save({ ownerId, agentId, name, content }: FileSave): Promise<FileWrite> {
    return this.writeOfAgent({
      ownerId,
      agentId,
      name,
      bytes: Buffer.from(content, 'utf8'),
      type: { kind: 'text', mediaType: savedFileMediaType(name) },
    });
  }

  /**
   * Writes bytes an agent's call brought (chat-elements KD-3, NFR-02): against the limit read now, kind and type by the
   * bytes, as an upload's, named by `signedFileName`.
   */
  saveBytes({
    ownerId,
    agentId,
    baseName,
    bytes,
    declaredType,
  }: BytesSave): Promise<FileWrite> {
    return this.writeOfAgent({
      ownerId,
      agentId,
      name: signedFileName(baseName, bytes),
      bytes,
      type: uploadedFileType(bytes, declaredType),
    });
  }

  /** Writes a file the agent added, unless it is larger than the limit read for this write. */
  private async writeOfAgent({
    ownerId,
    agentId,
    name,
    bytes,
    type,
  }: {
    readonly ownerId: string;
    readonly agentId: string;
    readonly name: string;
    readonly bytes: Buffer;
    readonly type: { kind: FileKind; mediaType: string };
  }): Promise<FileWrite> {
    const limitMb = await this.maxFileMb();
    if (exceedsFileLimit(bytes, limitMb)) return { kind: 'too_large', limitMb };
    const row = await this.rows.insert({
      ownerId,
      addedBy: agentId,
      name,
      ...type,
      size: bytes.byteLength,
      bytes,
    });
    return { kind: 'written', file: summaryOf(row) };
  }

  /**
   * The agent's files (KD-2): those its whole history refers to and, for a fork subagent, those of its parent's
   * entries through the fork point; read now, so a file saved by an earlier step is among them.
   */
  async ofAgent(agentId: string): Promise<FileSummary[]> {
    const session = await this.sessions.get(agentId);
    if (session === undefined)
      throw new Error(`Agent ${agentId} has no session`);
    const { parentId, forkedThroughSeq } = session;
    const inherited =
      parentId === null || forkedThroughSeq === null
        ? []
        : await this.history.through(parentId, forkedThroughSeq);
    return agentFiles({ own: await this.history.after(agentId, 0), inherited });
  }

  /**
   * The summaries of the files a start hands a child (KD-6, DC-11), checked against the caller's files;
   * `undefined` when any is not among them. No history is read for a call without files.
   */
  async givenBy(
    agentId: string,
    ids: readonly string[],
  ): Promise<FileSummary[] | undefined> {
    if (ids.length === 0) return [];
    return givenFiles(await this.ofAgent(agentId), ids);
  }

  /**
   * The agent's files as lines of the tree `rootId`'s list of `ownerId`, with who added each, newest first: the file
   * list of the agent's state. A file only `delivered` names, the entries a step has not written yet, is among them.
   */
  async listOfAgent(
    agentId: string,
    rootId: string,
    ownerId: string,
    delivered: readonly NewHistoryEntry[],
  ): Promise<ThreadFile[]> {
    const written = await this.ofAgent(agentId);
    const unwritten = agentFiles({ own: delivered, inherited: [] });
    const ids = new Set([...written, ...unwritten].map((file) => file.id));
    if (ids.size === 0) return [];
    const rows = await this.rows.listInTree(
      rootId,
      ownerId,
      unwritten.map((file) => file.id),
    );
    return rows.filter((row) => ids.has(row.id)).map(threadFileOf);
  }

  /**
   * The text of a file among `visible`, the agent's files (`ofAgent`), whose task belongs to `ownerId` (Invariant 2):
   * another's, a missing and an unreferenced id read alike, as `not_found` (AC-03.4).
   */
  async agentText(
    visible: readonly FileSummary[],
    ownerId: string,
    fileId: string,
  ): Promise<AgentText> {
    const known = visible.some((file) => file.id === fileId);
    const row = known ? await this.rows.find(fileId, ownerId) : undefined;
    if (row === undefined) return { kind: 'not_found' };
    const file = summaryOf(row);
    return file.kind === 'text'
      ? { kind: 'text', file, text: row.bytes.toString('utf8') }
      : { kind: 'not_text', file };
  }

  /**
   * The summaries of the files a message names, in its order and each once, when every one belongs to the sender;
   * `undefined` when any is another's, missing or a snapshot hidden from him, which read alike.
   */
  async ownSummaries(
    ownerId: string,
    ids: readonly string[],
  ): Promise<FileSummary[] | undefined> {
    if (ids.length === 0) return [];
    return givenFiles(
      (await this.rows.findOwned(ids, ownerId)).map(summaryOf),
      ids,
    );
  }

  /** The bytes of the owner's file for a model call (KD-4) and for a download; `undefined` when it is missing or another's. */
  async bytesOf(fileId: string, ownerId: string): Promise<Buffer | undefined> {
    return (await this.rows.find(fileId, ownerId))?.bytes;
  }

  /**
   * The files of `ownerId` the entries of the tree `rootId` refer to, newest first, with who added each, but the
   * snapshots hidden from him.
   */
  async listInTree(rootId: string, ownerId: string): Promise<ThreadFile[]> {
    return (await this.rows.shownInTree(rootId, ownerId)).map(threadFileOf);
  }
}
