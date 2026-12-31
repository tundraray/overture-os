import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import { render, testTranslator } from '../test-support';

import {
  describeAdminError,
  type AdminErrorContext,
  type AdminErrorText,
} from './admin-errors';

const t = testTranslator('errors');

/** A refusal as the form shows it: its text as markup, so the server text's language mark is seen. */
type Shown = { target: AdminErrorText['target']; text: string };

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
) =>
  new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    method: 'POST',
    path: '/api/admin/x',
    status,
    code,
    reason,
    bodyMessage: message,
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
      'a code without a text of its own reads the server message',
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
