import {
  TrackerTaskListResponseSchema,
  TrackerTaskViewSchema,
  type TrackerTaskListResponse,
  type TrackerTaskView,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

/** The user's tasks: one function per route, its answer parsed by the contract schema. */

const TASKS_ROUTE = '/api/tracker/tasks';

const taskRoute = (id: string): string =>
  `${TASKS_ROUTE}/${encodeURIComponent(id)}`;

export const trackerApi = {
  /** The tasks of every status, recently changed first. */
  list: (): Promise<TrackerTaskListResponse> =>
    apiRequest({
      path: `${TASKS_ROUTE}?status=all`,
      schema: TrackerTaskListResponseSchema,
    }),
  get: (id: string): Promise<TrackerTaskView> =>
    apiRequest({ path: taskRoute(id), schema: TrackerTaskViewSchema }),
  remove: (id: string): Promise<void> =>
    apiRequest({ path: taskRoute(id), method: 'DELETE' }),
};
