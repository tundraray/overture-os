import { MEGABYTE, type FileSummary } from '@overture-os/contracts';

export type ComposerFileState =
  | { status: 'uploading'; progress: number }
  | { status: 'uploaded'; summary: FileSummary }
  | { status: 'failed'; error: unknown };

export type ComposerAttachment = ComposerFileState & {
  key: string;
  file: File;
};

export type FileRefusal = { names: readonly string[]; limitMb: number };

export function selectAttachments(
  files: readonly File[],
  maxFileMb: number | undefined,
) {
  const accepted: File[] = [];
  const names: string[] = [];

  for (const file of files) {
    if (maxFileMb !== undefined && file.size > maxFileMb * MEGABYTE) {
      names.push(file.name);
    } else {
      accepted.push(file);
    }
  }

  const refusal: FileRefusal | null =
    maxFileMb === undefined || names.length === 0
      ? null
      : { names, limitMb: maxFileMb };

  return { accepted, refusal };
}

/** The server's summaries of the uploaded tiles, in their order. */
export const summariesOf = (
  tiles: readonly ComposerFileState[],
): FileSummary[] =>
  tiles.flatMap((tile) => (tile.status === 'uploaded' ? [tile.summary] : []));
