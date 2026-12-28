import {
  RecordDetailSchema,
  RecordSummarySchema,
} from '@overture-os/contracts';
import type { JsonRequest } from './chat-api';

export const recordRoute = (id: string): string =>
  `/api/library/${encodeURIComponent(id)}`;

export const RecordSummaryListSchema = RecordSummarySchema.array();

export function createLibraryReads(
  request: <T>(input: JsonRequest<T>) => Promise<T>,
) {
  return {
    list: () =>
      request({ path: '/api/library', schema: RecordSummaryListSchema }),
    get: (id: string) =>
      request({ path: recordRoute(id), schema: RecordDetailSchema }),
  };
}
