import { Inject, Injectable } from '@nestjs/common';
import {
  CHAT_TASK_TYPE,
  FileKindSchema,
  type FileSummary,
  parseSettingsValue,
  type ThreadFile,
} from '@overture-os/contracts';
import {
  type FileRow,
  FilesRepository,
  SettingsRepository,
} from '@overture-os/db';
import { exceedsFileLimit, uploadedFileType } from './file-rules';

/** An employee's upload as the route received it. */
export interface FileUpload {
  readonly ownerId: string;
  readonly name: string;
  readonly bytes: Buffer;
  /** The type the browser declared for the part; absent or empty when it declared none. */
  readonly declaredType: string | undefined;
}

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

/** Who saved a file of the list: the agent's conversation, its run name and whether it is a chat; null for an upload. */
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
    chat: row.addedByType === CHAT_TASK_TYPE,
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
  ) {}

  /** The limit of one file now, in megabytes. */
  async maxFileMb(): Promise<number> {
    const row = await this.settings.read('file_settings');
    return parseSettingsValue('file_settings', row.value).maxFileMb;
  }

  /** Writes an employee's upload: its kind by the bytes, its owner the employee, nobody's agent added it. */
  async upload({
    ownerId,
    name,
    bytes,
    declaredType,
  }: FileUpload): Promise<FileWrite> {
    const limitMb = await this.maxFileMb();
    if (exceedsFileLimit(bytes, limitMb)) return { kind: 'too_large', limitMb };
    const row = await this.rows.insert({
      ownerId,
      addedBy: null,
      name,
      ...uploadedFileType(bytes, declaredType),
      size: bytes.byteLength,
      bytes,
    });
    return { kind: 'written', file: summaryOf(row) };
  }

  /**
   * The summaries of the files a message names, in its order, when every one belongs to the sender; `undefined` when
   * any is another's or missing, which read alike (conversation-files DC-2).
   */
  async ownSummaries(
    ownerId: string,
    ids: readonly string[],
  ): Promise<FileSummary[] | undefined> {
    if (ids.length === 0) return [];
    const rows = new Map(
      (await this.rows.findOwned(ids, ownerId)).map((row) => [row.id, row]),
    );
    const summaries: FileSummary[] = [];
    for (const id of ids) {
      const row = rows.get(id);
      if (row === undefined) return undefined;
      summaries.push(summaryOf(row));
    }
    return summaries;
  }

  /** The bytes of the owner's file for a model call (KD-4); `undefined` when it is missing or another's. */
  async bytesOf(fileId: string, ownerId: string): Promise<Buffer | undefined> {
    return (await this.rows.find(fileId, ownerId))?.bytes;
  }

  /** The files the entries of the tree `rootId` refer to, newest first, with who added each (Flow 3). */
  async listInTree(rootId: string): Promise<ThreadFile[]> {
    const rows = await this.rows.listInTree(rootId);
    return rows.map((row) => ({
      ...summaryOf(row),
      createdAt: row.createdAt.toISOString(),
      addedBy: addedByOf(row),
    }));
  }

  /**
   * The file with its bytes when an entry of the tree `rootId` refers to it and it belongs to `ownerId`; `undefined`
   * otherwise — another's, a missing and an unreferenced file read alike (DC-14, Invariant 3).
   */
  async findInTree(
    rootId: string,
    fileId: string,
    ownerId: string,
  ): Promise<FileRow | undefined> {
    if (!(await this.rows.inTree(rootId, fileId))) return undefined;
    return this.rows.find(fileId, ownerId);
  }
}
