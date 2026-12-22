import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/lib/api/api-request';
import { testTranslator } from '@/test/intl';
import { render } from '@/test/render';
import {
  describeAdminError,
  type AdminErrorContext,
  type AdminErrorTarget,
} from './admin-errors';

const t = testTranslator('errors');

/** A refusal as the form shows it: its text as markup, so the server text's language mark is seen. */
type Shown = { target: AdminErrorTarget; text: string };

const markup = (text: ReactNode): string => render(text).container.innerHTML;

const shown = (error: unknown, context: AdminErrorContext): Shown | null => {
  const described = describeAdminError(t, error, context);
  return described === null
    ? null
    : { target: described.target, text: markup(described.text) };
};

/** An API refusal as `apiRequest` builds it from the error body. */
const refusal = (
  status: number,
  code: string,
  reason?: string,
  message?: string,
  model?: string,
) =>
  new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    method: 'POST',
    path: '/api/admin/x',
    status,
    code,
    reason,
    bodyMessage: message,
    model,
  });

const form = (text: string): Shown => ({ target: 'form', text });

describe('describeAdminError (C3 · web, Error handling)', () => {
  it.each<[string, ApiRequestError, AdminErrorContext, Shown | null]>([
    [
      'ADMIN_REQUIRED shows nothing',
      refusal(403, 'ADMIN_REQUIRED', undefined, 'Admin required'),
      {},
      null,
    ],
    [
      'LOGIN_TAKEN',
      refusal(409, 'LOGIN_TAKEN'),
      {},
      { target: 'login', text: 'This login is already taken' },
    ],
    // model-providers MC-4, MC-5, MC-7, MC-2
    [
      'MODEL_PROVIDER_NOT_FOUND names the provider',
      refusal(404, 'MODEL_PROVIDER_NOT_FOUND'),
      { providerName: 'google' },
      form(
        "Couldn't save: the google provider is gone. Close the window — the list will refresh.",
      ),
    ],
    [
      'MODEL_PROVIDER_INVALID embeddings_not_supported',
      refusal(422, 'MODEL_PROVIDER_INVALID', 'embeddings_not_supported'),
      {},
      form("Couldn't save: a provider of this type doesn't compute embeddings"),
    ],
    [
      'MODEL_DEFAULT_INVALID not_chat names the model from the body',
      refusal(
        422,
        'MODEL_DEFAULT_INVALID',
        'not_chat',
        undefined,
        'google/gemini-embedding-001',
      ),
      {},
      form(
        "Couldn't save: the google/gemini-embedding-001 model has another purpose",
      ),
    ],
    [
      'quota_out_of_range',
      refusal(422, 'GRANT_INVALID', 'quota_out_of_range'),
      {},
      {
        target: 'quota',
        text: 'Quota — $0.01 to $1,000,000, at most two decimal places',
      },
    ],
    [
      'GRANT_EXISTS of an allow',
      refusal(409, 'GRANT_EXISTS'),
      { grantEffect: 'allow' },
      form('This permission already exists'),
    ],
    [
      'GRANT_TARGET_UNKNOWN',
      refusal(422, 'GRANT_TARGET_UNKNOWN', 'model_unknown'),
      {},
      form(
        'This model no longer exists. Close the window and choose the model again.',
      ),
    ],
    [
      'GRANT_INVALID with another reason',
      refusal(422, 'GRANT_INVALID', 'quota_not_on_model_allow'),
      {},
      form(
        'Not allowed: a block is given only to a person, and a quota only to a model permission.',
      ),
    ],
    [
      'MCP check with the form text around it',
      refusal(422, 'MCP_SERVER_CHECK_FAILED', 'unauthorized'),
      { checkFailed: 'register' },
      form("Couldn't register: the server didn't accept the access token"),
    ],
    [
      'PROVIDER_INCOMPLETE',
      refusal(409, 'PROVIDER_INCOMPLETE'),
      {},
      form("Can't turn on: fill in the provider settings first."),
    ],
    [
      'a code without a UXRD text reads the server message',
      refusal(
        409,
        'BUILTIN_ROLE',
        undefined,
        'Built-in role cannot be changed',
      ),
      {},
      form(
        'Couldn\'t save: <span lang="en">Built-in role cannot be changed</span>',
      ),
    ],
    [
      'another VALIDATION_FAILED reads the server message',
      refusal(
        400,
        'VALIDATION_FAILED',
        'unknown_type',
        'Unknown provider type',
      ),
      {},
      form('Couldn\'t save: <span lang="en">Unknown provider type</span>'),
    ],
    [
      'no answer from the server',
      new ApiRequestError({
        kind: 'network',
        method: 'PUT',
        path: '/api/admin/settings/sign-in',
      }),
      {},
      form("Couldn't save: no connection to the server"),
    ],
  ])('%s', (_name, error, context, expected) => {
    expect(shown(error, context)).toEqual(expected);
  });
});
