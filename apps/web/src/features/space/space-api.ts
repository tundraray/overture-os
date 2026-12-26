import {
  FileItemSchema,
  ItemAudienceSchema,
  SpacePageSchema,
  type FileItem,
  type ItemAudience,
  type ItemAudienceBody,
  type SharedItemKind,
  type SpacePage,
  type SpaceQuery,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

/** A document, a file or a picture as the routes of sharing and deleting name it. */
export type ItemRef = { kind: SharedItemKind; id: string };

const itemRoute = ({ kind, id }: ItemRef): string =>
  `/api/space/${kind}/${encodeURIComponent(id)}`;

export const spaceApi = {
  /** A portion of one group, last changed first. */
  page: ({ group, filter, cursor }: SpaceQuery): Promise<SpacePage> => {
    const params = new URLSearchParams({ group, filter });
    if (cursor !== undefined) params.set('cursor', cursor);
    return apiRequest({
      path: `/api/space?${params.toString()}`,
      schema: SpacePageSchema,
    });
  },
  file: (id: string): Promise<FileItem> =>
    apiRequest({
      path: `/api/files/${encodeURIComponent(id)}`,
      schema: FileItemSchema,
    }),
  audience: (item: ItemRef): Promise<ItemAudience> =>
    apiRequest({
      path: `${itemRoute(item)}/audience`,
      schema: ItemAudienceSchema,
    }),
  saveAudience: (
    item: ItemRef,
    body: ItemAudienceBody,
  ): Promise<ItemAudience> =>
    apiRequest({
      path: `${itemRoute(item)}/audience`,
      method: 'PUT',
      body,
      schema: ItemAudienceSchema,
    }),
  remove: (item: ItemRef): Promise<void> =>
    apiRequest({ path: itemRoute(item), method: 'DELETE' }),
};
