import {
  MAX_FILE_MB_MAX,
  MEGABYTE,
  ThreadSummarySchema,
} from '@overture-os/contracts';

import { threadRoute } from './chat-api';

const NOT_IN_FILE_NAME = /[<>:"/\\|?*\p{Cc}]/gu;

export function exportFileName(
  title: string | null | undefined,
  untitled: string,
): string {
  const name = title?.trim() || untitled;
  return `${name.replaceAll(NOT_IN_FILE_NAME, '-')}.json`;
}

export const threadExportPath = (threadId: string): string =>
  `${threadRoute(threadId)}/export`;

export function threadImportSizeRefusal(bytes: number) {
  if (bytes > MAX_FILE_MB_MAX * MEGABYTE) {
    return { code: 'FILE_TOO_LARGE' as const, limitMb: MAX_FILE_MB_MAX };
  }
}

export function threadImport(file: File, titleSuffix: string) {
  const body = new FormData();
  body.append('titleSuffix', titleSuffix);
  body.append('file', file);
  return {
    path: '/api/threads/import',
    method: 'POST' as const,
    body,
    schema: ThreadSummarySchema,
  };
}
