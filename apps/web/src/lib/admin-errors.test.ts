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
    [
      'EMAIL_TAKEN',
      refusal(409, 'EMAIL_TAKEN'),
      {},
      { target: 'email', text: 'An employee with this email already exists' },
    ],
    [
      'weak_password',
      refusal(400, 'VALIDATION_FAILED', 'weak_password'),
      {},
      { target: 'password', text: 'Password — 12 to 256 characters' },
    ],
    [
      'ROLE_NAME_TAKEN',
      refusal(409, 'ROLE_NAME_TAKEN'),
      {},
      { target: 'name', text: 'This role already exists' },
    ],
    [
      'MCP_SERVER_NAME_TAKEN',
      refusal(409, 'MCP_SERVER_NAME_TAKEN'),
      {},
      { target: 'name', text: 'A server with this name already exists' },
    ],
    [
      'MODEL_ID_TAKEN at the model name field',
      refusal(409, 'MODEL_ID_TAKEN'),
      {},
      {
        target: 'modelName',
        text: 'A model with this ID is already in the catalog',
      },
    ],
    // model-providers MC-4, MC-5, MC-7, MC-2
    [
      'MODEL_PROVIDER_NAME_TAKEN at the name field',
      refusal(409, 'MODEL_PROVIDER_NAME_TAKEN'),
      {},
      { target: 'name', text: 'A provider with this name already exists' },
    ],
    [
      'MODEL_PROVIDER_NOT_FOUND names the provider',
      refusal(404, 'MODEL_PROVIDER_NOT_FOUND'),
      { providerName: 'google' },
      form(
        "Couldn't save: the google provider is gone. Close the window — the list will refresh.",
      ),
    ],
    [
      'MODEL_PROVIDER_HAS_MODELS',
      refusal(409, 'MODEL_PROVIDER_HAS_MODELS'),
      {},
      form(
        "Couldn't delete: the provider has models in the catalog. Remove them first.",
      ),
    ],
    [
      'MODEL_PROVIDER_INVALID provider_unknown names the provider',
      refusal(422, 'MODEL_PROVIDER_INVALID', 'provider_unknown'),
      { providerName: 'google' },
      form(
        "Couldn't save: the google provider no longer exists. Close the window and open it again.",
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
      'MODEL_DEFAULT_INVALID not_embedding names the model from the body',
      refusal(
        422,
        'MODEL_DEFAULT_INVALID',
        'not_embedding',
        undefined,
        'google/gemini-2.5-flash',
      ),
      {},
      form(
        "Couldn't save: the google/gemini-2.5-flash model has another purpose",
      ),
    ],
    [
      'MODEL_DEFAULT_INVALID model_unknown names the model from the body',
      refusal(
        422,
        'MODEL_DEFAULT_INVALID',
        'model_unknown',
        undefined,
        'google/gemini-2.5-flash',
      ),
      {},
      form(
        "Couldn't save: the google/gemini-2.5-flash model is no longer in the catalog",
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
      'GRANT_EXISTS of a deny',
      refusal(409, 'GRANT_EXISTS'),
      { grantEffect: 'deny' },
      form('This block already exists'),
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
      'PROVIDER_CHECK_FAILED invalid_document',
      refusal(422, 'PROVIDER_CHECK_FAILED', 'invalid_document'),
      {},
      form(
        "Couldn't check the provider settings: there's no OIDC description for this Issuer at this address. The settings weren't saved.",
      ),
    ],
    [
      'MCP check unreachable',
      refusal(422, 'MCP_SERVER_CHECK_FAILED', 'unreachable'),
      {},
      form("the server doesn't respond at this address"),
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
      'MCP_SERVER_INCOMPLETE',
      refusal(409, 'MCP_SERVER_INCOMPLETE'),
      {},
      form("Can't turn on: connect your account and get the tool list first."),
    ],
    [
      'PUBLIC_URL_REQUIRED',
      refusal(409, 'PUBLIC_URL_REQUIRED', undefined, 'Public URL required'),
      {},
      form(
        'Save the Overture OS public address in the sign-in settings first.',
      ),
    ],
    [
      'invalid_cursor',
      refusal(400, 'VALIDATION_FAILED', 'invalid_cursor', 'Invalid cursor'),
      {},
      form('The list has changed. Open the section again.'),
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
