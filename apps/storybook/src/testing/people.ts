import { http, HttpResponse } from 'msw';

import { fixtureId } from '@overture-os/contracts/testing';

import { adminUserPage } from '@/test/fixtures';

export const ANNA = { id: fixtureId(1), name: 'Anna Smith' };
export const BORIS = { id: fixtureId(2), name: 'Boris Stone' };

/** The search of people in "Who can see it", with nobody else to find. */
export const noPeopleHandler = http.get('/api/admin/users', () =>
  HttpResponse.json(adminUserPage([])),
);
