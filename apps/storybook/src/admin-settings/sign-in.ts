import { http, HttpResponse } from 'msw';

import { fixtureId } from '@overture-os/contracts/testing';

import { providerSummary, providerView, signInSettings } from '@/test/fixtures';

export const OKTA = fixtureId(501);
export const GOOGLE = fixtureId(502);

const okta = providerView({
  id: OKTA,
  name: 'Okta',
  enabled: true,
  options: {
    issuer: 'https://corp.okta.example',
    clientId: '0oa8f2k1x9QpLm',
    clientSecretSet: true,
  },
});

const google = providerView({
  id: GOOGLE,
  type: 'google',
  name: 'Google',
});

export const providersListHandler = http.get('/api/admin/providers', () =>
  HttpResponse.json([
    providerSummary({ id: OKTA, enabled: true }),
    providerSummary({ id: GOOGLE, type: 'google', name: 'Google' }),
  ]),
);

export const signInSettingsHandler = http.get(
  '/api/admin/settings/sign-in',
  () => HttpResponse.json(signInSettings()),
);

export const signInHandlers = [
  providersListHandler,
  signInSettingsHandler,
  http.get('/api/admin/providers/:id', ({ params }) =>
    HttpResponse.json(params['id'] === GOOGLE ? google : okta),
  ),
];
