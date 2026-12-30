import {
  ApiRequestError,
  describeApiError,
  isAbortError,
  type uploadFile,
} from './api-request';
import { selectAttachments } from './composer-files';
import {
  beforeText,
  holdsText,
  withState,
  type ComposerFile,
  type ComposerSeed,
  type SeedTarget,
} from './composer-seed';

type UploadLogger = Record<
  'info' | 'error',
  (message: string, fields: Record<string, unknown>) => void
>;

export type AttachFiles = {
  composerSeed: ComposerSeed;
  target: SeedTarget;
  files: readonly File[];
  /** The user's limit; `undefined` until the user is read — then the server's 413 checks the size. */
  maxFileMb: number | undefined;
  /** `uploadFile` with the application's own headers. */
  uploadFile: (
    input: Omit<Parameters<typeof uploadFile>[0], 'headers'>,
  ) => ReturnType<typeof uploadFile>;
  logger: UploadLogger;
};

/**
 * «Attach» — one for the menu, the paste and the drop (conversation-files KD-1, KD-4, CF-04, CF-05). A file larger
 * than the limit does not stand: the refusal line names every such file of this «attach» in one sentence, and the
 * previous line goes. Each other file becomes a tile and starts uploading at once; the tile follows its upload —
 * percent, then the server's summary or the failure. A 413 removes the tile and names the file with the server's
 * limit, which is current when the page's one is not. A cancelled upload is the user's choice and is neither a
 * failure nor logged. The log names the file, never its content. Returns the tiles that stood.
 */
export function attachFiles({
  composerSeed,
  target,
  files,
  maxFileMb,
  uploadFile,
  logger,
}: AttachFiles): readonly ComposerFile[] {
  const { accepted, refusal } = selectAttachments(files, maxFileMb);
  composerSeed.refuse(target, refusal);
  const tiles = accepted.map((file) =>
    startUpload({ composerSeed, target, uploadFile }, file),
  );
  composerSeed.addFiles(target, tiles);
  for (const tile of tiles) {
    report({ composerSeed, target, logger }, tile);
    followUpload(composerSeed, target, tile);
  }
  return tiles;
}

function startUpload(
  {
    composerSeed,
    target,
    uploadFile,
  }: Pick<AttachFiles, 'composerSeed' | 'target' | 'uploadFile'>,
  file: File,
): ComposerFile {
  const key = crypto.randomUUID();
  const upload = new AbortController();
  const outcome = uploadFile({
    file,
    signal: upload.signal,
    onProgress: (progress) =>
      composerSeed.updateFile(target, key, { status: 'uploading', progress }),
  });
  return { key, file, upload, outcome, status: 'uploading', progress: 0 };
}

/** The server refused the file for its size (413 `FILE_TOO_LARGE`): the file never stands in the field again. */
const isTooLarge = (
  error: unknown,
): error is ApiRequestError & { limitMb: number } =>
  error instanceof ApiRequestError && error.limitMb !== undefined;

/** Logs the upload's end once and names a file the server refused for its size in the refusal line (CF-05). */
function report(
  {
    composerSeed,
    target,
    logger,
  }: Pick<AttachFiles, 'composerSeed' | 'target' | 'logger'>,
  { file, outcome }: ComposerFile,
): void {
  outcome.then(
    (summary) =>
      logger.info('[web-feed] file uploaded', {
        fileId: summary.id,
        name: summary.name,
        kind: summary.kind,
        size: summary.size,
      }),
    (error: unknown) => {
      if (isAbortError(error)) return;
      logger.error('[web-feed] file upload failed', {
        ...describeApiError(error),
        name: file.name,
        mediaType: file.type,
        size: file.size,
      });
      if (isTooLarge(error))
        refuseTooLarge(composerSeed, target, file.name, error.limitMb);
    },
  );
}

/**
 * The tile in the field follows its upload: the summary, the failure, or gone after a 413. A tile a waiting message
 * took is not in the field and stays as it is; once the message comes back, its tiles follow again from where they
 * are (KD-3).
 */
export function followUpload(
  composerSeed: ComposerSeed,
  target: SeedTarget,
  tile: ComposerFile,
): void {
  tile.outcome.then(
    (summary) =>
      composerSeed.updateFile(target, tile.key, {
        status: 'uploaded',
        summary,
      }),
    (error: unknown) => {
      if (isAbortError(error)) return;
      if (isTooLarge(error)) composerSeed.removeFile(target, tile.key);
      else
        composerSeed.updateFile(target, tile.key, { status: 'failed', error });
    },
  );
}

/**
 * A message did not go: its text and tiles are in the target's draft at once, whether or not its field is on screen;
 * an open field then shows them itself (`useSendFailure`).
 */
export function returnMessage(
  composerSeed: ComposerSeed,
  target: SeedTarget,
  { text, files }: { text: string; files: readonly ComposerFile[] },
): void {
  // A field not opened here yet has its draft only in the storage: it is read before the message joins it.
  composerSeed.open(target);
  const typed = composerSeed.getState().typed.get(target) ?? '';
  if (!holdsText(typed, text))
    composerSeed.type(target, beforeText(text, typed));
  if (files.length === 0) return;
  composerSeed.addFiles(target, files);
  for (const tile of files)
    if (tile.status === 'uploading') followUpload(composerSeed, target, tile);
}

/**
 * The tiles a message took, as their uploads leave them, for the field to get back when the message does not go
 * (Invariant 1, State Transitions): a tile whose upload ended since is read at the call; a file the server refused for
 * its size is not returned — the refusal line names it.
 */
export function tilesAsUploaded(
  tiles: readonly ComposerFile[],
): () => readonly ComposerFile[] {
  const now: (ComposerFile | null)[] = [...tiles];
  for (const [index, tile] of tiles.entries()) {
    tile.outcome.then(
      (summary) => {
        now[index] = withState(tile, { status: 'uploaded', summary });
      },
      (error: unknown) => {
        now[index] = isTooLarge(error)
          ? null
          : withState(tile, { status: 'failed', error });
      },
    );
  }
  return () => now.filter((tile) => tile !== null);
}

/** Several 413s of one «attach» join one line, as the check before the upload does (DC-5). */
function refuseTooLarge(
  composerSeed: ComposerSeed,
  target: SeedTarget,
  name: string,
  limitMb: number,
): void {
  const current = composerSeed.getState().refusals.get(target);
  composerSeed.refuse(target, {
    names: current?.limitMb === limitMb ? [...current.names, name] : [name],
    limitMb,
  });
}
