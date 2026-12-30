import {
  ScheduleListResponseSchema,
  ScheduleNextRunResponseSchema,
  type ScheduleListResponse,
  type ScheduleNextRunRequest,
  type ScheduleNextRunResponse,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

export const schedulesApi = {
  /** The user's schedules, active ones by their next run first. */
  list: (): Promise<ScheduleListResponse> =>
    apiRequest({ path: '/api/schedules', schema: ScheduleListResponseSchema }),
  /** The next run of a rule in its time zone; writes nothing. */
  nextRun: (body: ScheduleNextRunRequest): Promise<ScheduleNextRunResponse> =>
    apiRequest({
      path: '/api/schedules/next-run',
      method: 'POST',
      body,
      schema: ScheduleNextRunResponseSchema,
    }),
};
