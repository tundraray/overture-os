import { type NextRequest, NextResponse } from 'next/server';

import { SENTRY_DSN_COOKIE } from '@/sentry-dsn-cookie';

/**
 * The address with every `%` of its path escaped, when the path has a broken percent escape; Next answers such a path
 * with a bare 500, and the escaped one opens its screen, which finds no such record.
 */
function escapedAddress({ nextUrl }: NextRequest): URL | undefined {
  try {
    decodeURIComponent(nextUrl.pathname);
    return undefined;
  } catch {
    const address = new URL(nextUrl);
    address.pathname = nextUrl.pathname.replaceAll('%', '%25');
    return address;
  }
}

// The root layout is prerendered at build, so the browser learns the runtime DSN from this cookie,
// read synchronously in `instrumentation-client.ts` before hydration (design-web-image.md, KD-4).
export function proxy(request: NextRequest): NextResponse {
  const address = escapedAddress(request);
  if (address !== undefined) return NextResponse.redirect(address);
  const response = NextResponse.next();
  response.cookies.set(SENTRY_DSN_COOKIE, process.env.SENTRY_DSN ?? '', {
    path: '/',
    sameSite: 'lax',
  });
  return response;
}

export const config = {
  matcher: ['/((?!api/|_next/).*)'],
};
