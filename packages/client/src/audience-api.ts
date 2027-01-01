import {
  AdminUserPageSchema,
  RoleListSchema,
  ShareUserPageSchema,
  type AdminUserPage,
  type RoleList,
  type ShareUserPage,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

interface UserPageQuery {
  query: string;
  cursor: string | null;
}

/** A page by name; an empty `query` and the first page's `null` cursor are not sent. */
function usersPath({ query, cursor }: UserPageQuery): string {
  const params = new URLSearchParams();
  if (query !== '') params.set('query', query);
  if (cursor !== null) params.set('cursor', cursor);

  const search = params.toString();
  return `/api/admin/users${search === '' ? '' : `?${search}`}`;
}

/**
 * The holders a plugin can be shared with: the roles and the users of the panel's routes. The share window and
 * the panel's lists read them through these functions.
 */
export const audienceApi = {
  roles: (): Promise<RoleList> =>
    apiRequest({ path: '/api/admin/roles', schema: RoleListSchema }),
  /** The administrator's full page of users. */
  users: (page: UserPageQuery): Promise<AdminUserPage> =>
    apiRequest({ path: usersPath(page), schema: AdminUserPageSchema }),
  /** What "Share" picks from, the first page alone: a user who is not an administrator gets only active users. */
  shareUsers: (query: string): Promise<ShareUserPage> =>
    apiRequest({
      path: usersPath({ query, cursor: null }),
      schema: ShareUserPageSchema,
    }),
};
