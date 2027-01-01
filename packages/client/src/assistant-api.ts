import {
  ActivityListSchema,
  ActivityViewSchema,
  type ActivityList,
  type ActivityView,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

const ACTIVITIES_ROUTE = '/api/assistant/activities';

/** The reads of the user's activities with the assistant; the server takes the owner from the session. */
export const assistantApi = {
  activities: (): Promise<ActivityList> =>
    apiRequest({ path: ACTIVITIES_ROUTE, schema: ActivityListSchema }),
  activity: (id: string): Promise<ActivityView> =>
    apiRequest({
      path: `${ACTIVITIES_ROUTE}/${encodeURIComponent(id)}`,
      schema: ActivityViewSchema,
    }),
};
