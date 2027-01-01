import {
  MemoryHistoryViewSchema,
  MyMemoryViewSchema,
  type MemoryHistoryView,
  type MyMemoryView,
  type MyModels,
  type RevertMemoryBody,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';
import { models } from './threads-api-client';

/**
 * `models` for the quota lines of a feed: the lines shown together share one read while it is in flight;
 * a line shown later reads again, so it never gets amounts older than itself. One per shell.
 */
export function createFeedModelsRead(): () => Promise<MyModels> {
  let inFlight: Promise<MyModels> | null = null;

  return () => {
    inFlight ??= models().finally(() => {
      inFlight = null;
    });

    return inFlight;
  };
}

const memoryRoute = (memoryId: string): string =>
  `/api/memory/${encodeURIComponent(memoryId)}`;

export const memoryApi = {
  /** "My memory": the signed-in user's records, most recently changed first. */
  memory: (): Promise<MyMemoryView> =>
    apiRequest({ path: '/api/memory', schema: MyMemoryViewSchema }),
  /** 204 also when the record is gone or is not the user's. */
  deleteMemory: (memoryId: string): Promise<void> =>
    apiRequest({ path: memoryRoute(memoryId), method: 'DELETE' }),
  /** The record's versions, newest (current) first; 404 for a record that is not the user's. */
  memoryHistory: (memoryId: string): Promise<MemoryHistoryView> =>
    apiRequest({
      path: `${memoryRoute(memoryId)}/history`,
      schema: MemoryHistoryViewSchema,
    }),
  /** 409 `RECORD_VERSION_CONFLICT` when `body.expectedVersion` is no longer the current one. */
  revertMemory: (
    memoryId: string,
    body: RevertMemoryBody,
  ): Promise<MemoryHistoryView> =>
    apiRequest({
      path: `${memoryRoute(memoryId)}/revert`,
      method: 'POST',
      body,
      schema: MemoryHistoryViewSchema,
    }),
};
