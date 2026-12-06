import { MEGABYTE, type FileSummary } from '@overture-os/contracts';

import {
  withState,
  type ComposerFile,
  type ComposerSeed,
  type SeedTarget,
} from '@/lib/shell/composer-seed';
import {
  ApiRequestError,
  describeApiError,
  isAbortError,
  uploadFile,
} from '@/lib/api/api-request';
import { logger } from '@/lib/logger';

export type AttachFiles = {
  composerSeed: ComposerSeed;
  target: SeedTarget;
  files: readonly File[];
  /** The user's limit; `undefined` until the user is read — then the server's 413 checks the size. */
  maxFileMb: number | undefined;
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
}: AttachFiles): readonly ComposerFile[] {
  const tooLarge = (file: File): boolean =>
    maxFileMb !== undefined && file.size > maxFileMb * MEGABYTE;
  const refused = files.filter(tooLarge);
  composerSeed.refuse(
    target,
    maxFileMb === undefined || refused.length === 0
      ? null
      : { names: refused.map((file) => file.name), limitMb: maxFileMb },
  );
  const tiles = files
    .filter((file) => !tooLarge(file))
    .map((file) => startUpload(composerSeed, target, file));
  composerSeed.addFiles(target, tiles);
  for (const tile of tiles) {
    report(composerSeed, target, tile);
    followUpload(composerSeed, target, tile);
  }
  return tiles;
}

function startUpload(
  composerSeed: ComposerSeed,
  target: SeedTarget,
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
  composerSeed: ComposerSeed,
  target: SeedTarget,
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
 * The tiles a message took, as their uploads leave them, for the field to get back when the message does not go
 * (Invariant 1, State Transitions): a tile whose upload ended since is read at the call; a file the server refused for
 * its size is not returned — the refusal line names it.
 */
export function tilesAsUploaded(
  tiles: readonly ComposerFile[],
): () => readonly ComposerFile[] {
  const now: (ComposerFile | null)[] = [...tiles];
  tiles.forEach((tile, index) => {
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
  });
  return () => now.filter((tile) => tile !== null);
}

/** The server's summaries of the uploaded tiles, in their order. */
export const summariesOf = (tiles: readonly ComposerFile[]): FileSummary[] =>
  tiles.flatMap((tile) => (tile.status === 'uploaded' ? [tile.summary] : []));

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
