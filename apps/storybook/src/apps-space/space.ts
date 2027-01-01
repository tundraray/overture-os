import { http, HttpResponse } from 'msw';

import { fileContentUrl } from '@overture-os/client';
import type { FileItem, SpaceItem } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import { ANNA, BORIS } from '../testing/people';

import { APP } from './data';

const AT = '2026-12-20T14:36:00.000Z';

type Owned<K extends SpaceItem['kind']> = Extract<
  SpaceItem,
  { kind: K; access: 'owner' }
>;

export const DOCUMENT: Owned<'document'> = {
  kind: 'document',
  id: 7,
  title: 'Review of the payment incidents',
  description: 'Five incidents of the week and their causes',
  report: false,
  updatedAt: AT,
  owner: ANNA,
  access: 'owner',
  threadId: fixtureId(90),
};

export const FILE: Owned<'file'> = {
  kind: 'file',
  id: fixtureId(62),
  title: 'refunds-by-region.csv',
  fileKind: 'other',
  mediaType: 'text/csv',
  size: 48_200,
  updatedAt: AT,
  owner: ANNA,
  access: 'owner',
  threadId: fixtureId(90),
};

export const IMAGE_ITEM: Owned<'file'> = {
  ...FILE,
  id: fixtureId(63),
  title: 'errors-by-hour.svg',
  fileKind: 'image',
  mediaType: 'image/svg+xml',
  size: 1240,
};

export const APP_ITEM: SpaceItem = {
  kind: 'app',
  id: APP,
  title: 'Payment errors',
  description: 'Errors of the payment services and their reviews',
  updatedAt: AT,
  owner: ANNA,
  access: 'owner',
};

export const SHARED: SpaceItem[] = [
  {
    kind: 'document',
    id: 8,
    title: 'On-call handbook',
    description: 'What to do with a firing alert',
    report: true,
    updatedAt: AT,
    owner: BORIS,
    access: 'comment',
  },
  {
    ...FILE,
    id: fixtureId(64),
    title: 'capacity-plan.pdf',
    fileKind: 'pdf',
    mediaType: 'application/pdf',
    owner: BORIS,
    access: 'view',
  },
  {
    ...APP_ITEM,
    id: fixtureId(22),
    title: 'Release checklist',
    description: 'The steps of a release and who did each one',
    owner: BORIS,
    access: 'view',
  },
];

const MINE: SpaceItem[] = [DOCUMENT, FILE, IMAGE_ITEM, APP_ITEM];

const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320"><rect width="640" height="320" fill="#eef2f6"/>${[
  40, 90, 250, 170, 110,
]
  .map(
    (height, index) =>
      `<rect x="${60 + index * 110}" y="${290 - height}" width="70" height="${height}" fill="#3b6ea8"/>`,
  )
  .join('')}</svg>`;

/** The bytes of the picture. */
export const imageContent = http.get(
  fileContentUrl(IMAGE_ITEM.id),
  () =>
    new HttpResponse(picture, { headers: { 'Content-Type': 'image/svg+xml' } }),
);

/** The two groups of Space, each in one portion unless `more` is set. */
export const spaceHandler = ({
  mine = MINE,
  shared = SHARED,
  more = false,
}: { mine?: SpaceItem[]; shared?: SpaceItem[]; more?: boolean } = {}) =>
  http.get('/api/space', ({ request }) => {
    const group = new URL(request.url).searchParams.get('group');
    const items = group === 'mine' ? mine : shared;
    return HttpResponse.json({
      items,
      total: more && group === 'mine' ? 57 : items.length,
      nextCursor: more && group === 'mine' ? 'next' : null,
    });
  });

/** A file as its page reads it. */
export const fileItem = (
  item: Owned<'file'>,
  access: 'owner' | 'view' = 'owner',
): FileItem => {
  const common = {
    id: item.id,
    name: item.title,
    mediaType: item.mediaType,
    kind: item.fileKind,
    size: item.size,
    createdAt: AT,
  };

  return access === 'owner'
    ? { ...common, owner: ANNA, access, threadId: item.threadId }
    : { ...common, owner: BORIS, access };
};
