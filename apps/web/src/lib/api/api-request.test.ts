import { delay, http, HttpResponse } from 'msw';
import { z } from 'zod';
import { afterEach, describe, expect, it } from 'vitest';
import { server } from '@/test/msw-server';
import {
  apiRequest,
  isAbortError,
  setAdminRequiredHandler,
  setUnauthorizedHandler,
  uploadFile,
} from './api-request';

const API = 'http://api.test';

type Case = {
  name: string;
  registerHandler: boolean;
  status: number;
  body: Record<string, unknown>;
  expected: {
    events: string[];
    error: {
      kind: string;
      status: number;
      code?: string;
      reason?: string;
      message: string;
    };
  };
};

const cases: Case[] = [
  {
    name: '401 AUTH_REQUIRED reaches the registered handler with its code, then the caller',
    registerHandler: true,
    status: 401,
    body: {
      statusCode: 401,
      message: 'Sign in required',
      errorCode: 'AUTH_REQUIRED',
    },
    expected: {
      events: ['handler:AUTH_REQUIRED', 'caller'],
      error: {
        kind: 'http',
        status: 401,
        code: 'AUTH_REQUIRED',
        message: 'Sign in required',
      },
    },
  },
  {
    name: '401 without a registered handler still reaches the caller',
    registerHandler: false,
    status: 401,
    body: {
      statusCode: 401,
      message: 'Account disabled',
      errorCode: 'ACCOUNT_DISABLED',
    },
    expected: {
      events: ['caller'],
      error: {
        kind: 'http',
        status: 401,
        code: 'ACCOUNT_DISABLED',
        message: 'Account disabled',
      },
    },
  },
  {
    name: '400 carries reason and message from the body and skips the 401 handler',
    registerHandler: true,
    status: 400,
    body: {
      statusCode: 400,
      message: 'Password too weak',
      errorCode: 'VALIDATION_FAILED',
      reason: 'weak_password',
    },
    expected: {
      events: ['caller'],
      error: {
        kind: 'http',
        status: 400,
        code: 'VALIDATION_FAILED',
        reason: 'weak_password',
        message: 'Password too weak',
      },
    },
  },
  // KD-2, DC-2: a 403 ADMIN_REQUIRED calls the admin-required handler once before the caller gets the error, and another 403 does not
  {
    name: 'a 403 ADMIN_REQUIRED calls the admin-required handler once before the caller gets the error',
    registerHandler: true,
    status: 403,
    body: {
      statusCode: 403,
      message: 'Administrator right required',
      errorCode: 'ADMIN_REQUIRED',
    },
    expected: {
      events: ['admin-handler', 'caller'],
      error: {
        kind: 'http',
        status: 403,
        code: 'ADMIN_REQUIRED',
        message: 'Administrator right required',
      },
    },
  },
  {
    name: 'another 403 does not call the admin-required handler',
    registerHandler: true,
    status: 403,
    body: { statusCode: 403, message: 'Tool denied', errorCode: 'TOOL_DENIED' },
    expected: {
      events: ['caller'],
      error: {
        kind: 'http',
        status: 403,
        code: 'TOOL_DENIED',
        message: 'Tool denied',
      },
    },
  },
];

afterEach(() => {
  setUnauthorizedHandler(null);
  setAdminRequiredHandler(null);
});

// DC-13 (core share): 401 goes to the registered handler with its code before the caller gets the error
describe('apiRequest: error answers', () => {
  it.each(cases)(
    '$name',
    async ({ registerHandler, status, body, expected }) => {
      const events: string[] = [];
      if (registerHandler) {
        setUnauthorizedHandler((code) => events.push(`handler:${code}`));
        setAdminRequiredHandler(() => events.push('admin-handler'));
      }
      server.use(
        http.post(`${API}/api/thing`, () =>
          HttpResponse.json(body, { status }),
        ),
      );

      const error = await apiRequest({
        path: '/api/thing',
        method: 'POST',
        body: {},
        schema: z.object({}),
      }).then(
        () => undefined,
        (reason: unknown) => {
          events.push('caller');
          return reason;
        },
      );

      expect(events).toEqual(expected.events);
      expect(error).toMatchObject({
        name: 'ApiRequestError',
        ...expected.error,
      });
    },
  );
});

type UploadCase = {
  name: string;
  /** The answer of POST /api/files; `null` never answers, and the upload is cancelled meanwhile. */
  answer: { status: number; body: Record<string, unknown> } | null;
  expected: { events: string[]; error: Record<string, unknown> };
};

const uploadCases: UploadCase[] = [
  {
    name: 'a 413 FILE_TOO_LARGE carries the limit from the body',
    answer: {
      status: 413,
      body: {
        statusCode: 413,
        message: 'File too large',
        errorCode: 'FILE_TOO_LARGE',
        limitMb: 20,
      },
    },
    expected: {
      events: ['caller'],
      error: {
        name: 'ApiRequestError',
        status: 413,
        code: 'FILE_TOO_LARGE',
        limitMb: 20,
      },
    },
  },
  {
    name: 'a 401 reaches the shared sign-in handler before the caller',
    answer: {
      status: 401,
      body: {
        statusCode: 401,
        message: 'Sign in required',
        errorCode: 'AUTH_REQUIRED',
      },
    },
    expected: {
      events: ['handler:AUTH_REQUIRED', 'caller'],
      error: { name: 'ApiRequestError', status: 401, code: 'AUTH_REQUIRED' },
    },
  },
  {
    name: 'a cancelled upload rejects with an AbortError, not a failure',
    answer: null,
    expected: { events: ['caller'], error: { name: 'AbortError' } },
  },
];

// conversation-files KD-4, DC-4: the refusal line needs the limit, and an upload never bypasses the 401 handler
describe('uploadFile: error answers', () => {
  it.each(uploadCases)('$name', async ({ answer, expected }) => {
    const events: string[] = [];
    setUnauthorizedHandler((code) => events.push(`handler:${code}`));
    server.use(
      http.post(`${API}/api/files`, async () => {
        if (answer === null) await delay('infinite');
        return HttpResponse.json(answer?.body, { status: answer?.status });
      }),
    );
    const controller = new AbortController();

    const upload = uploadFile({
      file: new File(['fruit'], 'fruit.txt', { type: 'text/plain' }),
      signal: controller.signal,
      onProgress: () => {},
    });
    if (answer === null) setTimeout(() => controller.abort(), 10);
    const error = await upload.then(
      () => undefined,
      (reason: unknown) => {
        events.push('caller');
        return reason;
      },
    );

    expect(events).toEqual(expected.events);
    expect(error).toMatchObject(expected.error);
    expect(isAbortError(error)).toBe(answer === null);
  });
});
