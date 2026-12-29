import { z } from 'zod';

import { FileKindSchema } from './files';
import { ItemLevelSchema, ItemPersonSchema, ItemThreadIdSchema } from './items';
import { DocumentIdSchema } from './threads';

/** Items of one portion of GET /api/space. */
export const SPACE_PAGE_SIZE = 24;

/** The viewer's own items, or the items others opened to him. */
export const SpaceGroupSchema = z.enum(['mine', 'shared']);
export type SpaceGroup = z.infer<typeof SpaceGroupSchema>;

/** The kinds of items listed; `files` — files and pictures. */
export const SpaceFilterSchema = z.enum(['all', 'documents', 'files', 'apps']);
export type SpaceFilter = z.infer<typeof SpaceFilterSchema>;

/** Query of GET /api/space. */
export const SpaceQuerySchema = z.object({
  group: SpaceGroupSchema,
  filter: SpaceFilterSchema,
  cursor: z.string().optional(),
});
export type SpaceQuery = z.infer<typeof SpaceQuerySchema>;

const itemFields = {
  title: z.string(),
  /** A document — the time of its current version, a file — of its creation, an app — of its last change. */
  updatedAt: z.iso.datetime(),
  owner: ItemPersonSchema,
};

const documentFields = {
  ...itemFields,
  kind: z.literal('document'),
  id: DocumentIdSchema,
  description: z.string(),
  report: z.boolean(),
};

export const SpaceDocumentSchema = z.discriminatedUnion('access', [
  z.object({
    ...documentFields,
    access: z.literal('owner'),
    threadId: ItemThreadIdSchema,
  }),
  z.object({ ...documentFields, access: ItemLevelSchema }),
]);

const fileFields = {
  ...itemFields,
  kind: z.literal('file'),
  id: z.uuid(),
  /** `image` — the card shows the picture from GET /api/files/:fileId/content. */
  fileKind: FileKindSchema,
  mediaType: z.string(),
  size: z.number().int().nonnegative(),
};

const SpaceFileSchema = z.discriminatedUnion('access', [
  z.object({
    ...fileFields,
    access: z.literal('owner'),
    threadId: ItemThreadIdSchema,
  }),
  z.object({ ...fileFields, access: z.literal('view') }),
]);

const SpaceAppSchema = z.object({
  ...itemFields,
  kind: z.literal('app'),
  id: z.uuid(),
  description: z.string(),
  access: z.enum(['owner', 'view']),
});

export const SpaceItemSchema = z.discriminatedUnion('kind', [
  SpaceDocumentSchema,
  SpaceFileSchema,
  SpaceAppSchema,
]);
export type SpaceItem = z.infer<typeof SpaceItemSchema>;

/** Response of GET /api/space: a portion of one group, last changed first. */
export const SpacePageSchema = z.object({
  items: z.array(SpaceItemSchema),
  /** The items of the group under the same filter. */
  total: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});
export type SpacePage = z.infer<typeof SpacePageSchema>;

/** The kinds shared and deleted under /api/space/:kind/:id; an app keeps its library routes. */
export const SharedItemKindSchema = z.enum(['document', 'file']);
export type SharedItemKind = z.infer<typeof SharedItemKindSchema>;

const HolderLevelSchema = z.object({ id: z.uuid(), level: ItemLevelSchema });

const HolderLevelsSchema = z
  .array(HolderLevelSchema)
  .refine(
    (holders) => new Set(holders.map(({ id }) => id)).size === holders.length,
    { message: 'Holders must not repeat' },
  );

/** Body of PUT /api/space/:kind/:id/audience: the whole circle of holders; a file takes only the level `view`. */
export const ItemAudienceBodySchema = z.object({
  /** The level of everyone; `null` — not open to everyone. */
  everyone: ItemLevelSchema.nullable(),
  roles: HolderLevelsSchema,
  users: HolderLevelsSchema,
});
export type ItemAudienceBody = z.infer<typeof ItemAudienceBodySchema>;

const NamedHolderSchema = HolderLevelSchema.extend({ name: z.string() });

/** Response of GET and PUT /api/space/:kind/:id/audience, for the item's owner only. */
export const ItemAudienceSchema = z.object({
  everyone: ItemLevelSchema.nullable(),
  roles: z.array(NamedHolderSchema),
  users: z.array(NamedHolderSchema),
});
export type ItemAudience = z.infer<typeof ItemAudienceSchema>;
