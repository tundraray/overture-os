import { apiRequest } from '@overture-os/client';
import {
  DesktopAuthorizationSchema,
  ProviderButtonListSchema,
  type DesktopAuthorization,
  type DesktopAuthorizeBody,
  type PasswordSignInBody,
  type ProviderButtonList,
  type SignOutBody,
} from '@overture-os/contracts';

function authorizeDesktop(
  body: DesktopAuthorizeBody,
): Promise<DesktopAuthorization> {
  return apiRequest({
    path: '/api/auth/desktop/authorize',
    method: 'POST',
    body,
    schema: DesktopAuthorizationSchema,
  });
}

/** 204 also without a session; with `pushEndpoint` the server deletes this browser's subscription (attention-push KD-7). */
async function signOut(body?: SignOutBody): Promise<void> {
  await apiRequest({ path: '/api/auth/sign-out', method: 'POST', body });
}

async function providers(): Promise<ProviderButtonList> {
  return apiRequest({
    path: '/api/auth/providers',
    schema: ProviderButtonListSchema,
  });
}

/** 204 and the session cookie; 401 `INVALID_CREDENTIALS` or `ACCOUNT_DISABLED` surfaces as `http`. */
async function signInWithPassword(body: PasswordSignInBody): Promise<void> {
  await apiRequest({ path: '/api/auth/password', method: 'POST', body });
}

/** The provider sign-in answers 302 to the provider, so the tab goes to this address instead of a request. */
function providerSignInUrl(providerId: string, next: string): string {
  const query = new URLSearchParams({ next }).toString();
  return `/api/auth/sign-in/${encodeURIComponent(providerId)}?${query}`;
}

export const authApi = {
  authorizeDesktop,
  signOut,
  providers,
  signInWithPassword,
  providerSignInUrl,
};
