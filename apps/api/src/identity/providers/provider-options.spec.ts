import { HttpException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProviderType } from '@overture-os/contracts';

import {
  resolveProviderOptions,
  type ProviderOptions,
  type ProviderOptionsInput,
} from './provider-options';

const ISSUER = 'https://idp.example.com';

const DISCOVERY = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/authorize`,
  token_endpoint: `${ISSUER}/token`,
  jwks_uri: `${ISSUER}/jwks`,
};

/** Replaces the global `fetch`: answers every request with the given outcome and remembers the URLs asked. */
function stubFetch(answer: () => Promise<Response>): string[] {
  const urls: string[] = [];

  vi.stubGlobal('fetch', (url: string) => {
    urls.push(url);
    return answer();
  });

  return urls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const json =
  (body: unknown, status = 200) =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

/** The status and body of the error a call throws, or `null` when it resolves. */
async function failureOf(
  action: () => unknown,
): Promise<{ status: number; body: unknown } | null> {
  try {
    await action();
    return null;
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;

    return { status: error.getStatus(), body: error.getResponse() };
  }
}

// an oidc issuer that fails discovery is never stored.
describe('provider options by type: the stored fields and the PROVIDER_CHECK_FAILED reasons', () => {
  it.each([
    {
      issuer: 'http://idp.example.com',
      answer: json(DISCOVERY),
      reason: 'insecure_url',
      asked: false,
    },
    {
      issuer: ISSUER,
      answer: () => Promise.reject(new TypeError('fetch failed')),
      reason: 'unreachable',
      asked: true,
    },
    {
      issuer: ISSUER,
      answer: json({ ...DISCOVERY, issuer: 'https://other.example.com' }),
      reason: 'invalid_document',
      asked: true,
    },
  ])(
    'oidc issuer $issuer -> 422 $reason',
    async ({ issuer, answer, reason, asked }) => {
      const urls = stubFetch(answer);

      const failure = await failureOf(() =>
        resolveProviderOptions({
          type: 'oidc',
          stored: {},
          input: { issuer },
        }),
      );

      expect(failure).toEqual({
        status: 422,
        body: expect.objectContaining({
          errorCode: 'PROVIDER_CHECK_FAILED',
          reason,
        }),
      });

      expect(urls.length > 0).toBe(asked);
    },
  );

  it.each([
    {
      case: 'secret kept when not sent, unchanged issuer not checked again',
      type: 'oidc',
      stored: { issuer: ISSUER, clientId: 'old', clientSecret: 's' },
      input: { clientId: 'new' },
      expected: { issuer: ISSUER, clientId: 'new', clientSecret: 's' },
      asked: [],
    },
    {
      case: 'google keeps only its own fields',
      type: 'google',
      stored: {},
      input: { issuer: 'http://evil.example.com', clientId: 'id' },
      expected: { clientId: 'id' },
      asked: [],
    },
  ] satisfies {
    case: string;
    type: ProviderType;
    stored: ProviderOptions;
    input: ProviderOptionsInput;
    expected: ProviderOptions;
    asked: string[];
  }[])('$case', async ({ type, stored, input, expected, asked }) => {
    const urls = stubFetch(json(DISCOVERY));

    await expect(
      resolveProviderOptions({ type, stored, input }),
    ).resolves.toEqual(expected);

    expect(urls).toEqual(asked);
  });
});
