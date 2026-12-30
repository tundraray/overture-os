import {
  ScheduleListResponseSchema,
  type ScheduleListResponse,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

export const schedulesApi = {
  /** The user's schedules, active ones by their next run first. */
  list: (): Promise<ScheduleListResponse> =>
    apiRequest({ path: '/api/schedules', schema: ScheduleListResponseSchema }),
};
