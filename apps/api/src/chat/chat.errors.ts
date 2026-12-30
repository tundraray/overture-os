import type { HttpException } from '@nestjs/common';

import type {
  ExportTooLargeError,
  FileTooLargeError,
  ImportFileTooLargeError,
} from '@overture-os/contracts';

import { httpErrorWith } from '../common/api-error';

/** 413 FILE_TOO_LARGE (conversation-files KD-3): the file is larger than the limit `limitMb`, named in the body. */
export function fileTooLarge(limitMb: number): HttpException {
  return httpErrorWith('FILE_TOO_LARGE', {
    limitMb,
  } satisfies Pick<FileTooLargeError, 'limitMb'>);
}

/** 422 EXPORT_TOO_LARGE (history-organisation KD-5): the export file would be larger than the limit `limitMb`. */
export function exportTooLarge(limitMb: number): HttpException {
  return httpErrorWith('EXPORT_TOO_LARGE', {
    limitMb,
  } satisfies Pick<ExportTooLargeError, 'limitMb'>);
}

/**
 * 413 IMPORT_FILE_TOO_LARGE (history-organisation KD-6): the file `fileName` inside an export file is larger than the
 * current limit `limitMb` of a conversation file.
 */
export function importFileTooLarge(
  fileName: string,
  limitMb: number,
): HttpException {
  return httpErrorWith('IMPORT_FILE_TOO_LARGE', {
    fileName,
    limitMb,
  } satisfies Pick<ImportFileTooLargeError, 'fileName' | 'limitMb'>);
}
