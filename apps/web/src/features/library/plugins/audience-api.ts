import {
  AdminUserPageSchema,
  RoleListSchema,
  type AdminUserPage,
  type RoleList,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

/**
 * The holders a plugin can be shared with: the roles and the employees of the panel's routes. The administrator's
 * share window and the panel's lists read them through these functions.
 */
export const audienceApi = {
  roles: (): Promise<RoleList> =>
    apiRequest({ path: '/api/admin/roles', schema: RoleListSchema }),
  /** A page by name; an empty `query` and the first page's `null` cursor are not sent. */
  users({
    query,
    cursor,
  }: {
    query: string;
    cursor: string | null;
  }): Promise<AdminUserPage> {
    const params = new URLSearchParams();
    if (query !== '') params.set('query', query);
    if (cursor !== null) params.set('cursor', cursor);
    const search = params.toString();
    return apiRequest({
      path: `/api/admin/users${search === '' ? '' : `?${search}`}`,
      schema: AdminUserPageSchema,
    });
  },
};
