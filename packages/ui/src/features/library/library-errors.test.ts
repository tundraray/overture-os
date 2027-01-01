import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import { render, testTranslator } from '../../test-support';

import {
  describeLibraryError,
  isHiddenFromViewer,
  type LibraryErrorText,
} from './library-errors';

const t = testTranslator('errors');

/** A refusal as `apiRequest` builds it from the error body. */
const refusal = (
  status: number,
  code: string,
  reason?: string,
  message?: string,
): ApiRequestError =>
  new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    method: 'PUT',
    path: '/api/library/r1',
    status,
    code,
    reason,
    bodyMessage: message,
  });

/** A library error as the page shows it: its text as markup, so the server text's language mark is seen. */
type Shown = Omit<LibraryErrorText, 'text'> & { text: string };

type Outcome = Shown | string | boolean | null;

const markup = (text: ReactNode): string => render(text).container.innerHTML;

const libraryError = (
  error: unknown,
  context: Parameters<typeof describeLibraryError>[2],
): Shown => {
  const described = describeLibraryError(t, error, context);
  return { ...described, text: markup(described.text) };
};

// Catches: a refusal shown at the wrong place of the form;
// «Not found» on any 403, or an error instead of «Not found» on the memory 403.
describe('describeLibraryError and isHiddenFromViewer', () => {
  it.each<[string, () => Outcome, Outcome]>([
    [
      '404 in the editor → the page gives way to «Not found»',
      () => libraryError(refusal(404, 'RECORD_NOT_FOUND'), { where: 'editor' }),
      {
        place: { at: 'screen' },
        text: "This agent or deep agent doesn't exist: it was deleted, closed to you, or the link is wrong.",
      },
    ],
    [
      '409 conflict in the user editor → the conflict with the changed fields',
      () =>
        libraryError(refusal(409, 'RECORD_VERSION_CONFLICT'), {
          where: 'editor',
          changedFields: ['Instructions', 'Model'],
        }),
      {
        place: { at: 'conflict' },
        text: 'You already saved changes in another window or in a chat. Changed there: Instructions, Model.',
      },
    ],
    // 409 RECORD_NAME_TAKEN → the field «Name»
    [
      'name taken, own',
      () =>
        libraryError(refusal(409, 'RECORD_NAME_TAKEN', 'own'), {
          where: 'editor',
          kind: 'agent',
          name: 'Summary',
        }),
      {
        place: { at: 'field', field: 'name' },
        text: 'You already have an agent “Summary”',
      },
    ],
    // 422 RECORD_REJECTED by reason
    [
      '422 server_not_allowed → the field «Systems»',
      () =>
        libraryError(refusal(422, 'RECORD_REJECTED', 'server_not_allowed'), {
          where: 'editor',
          server: 'sentry',
        }),
      {
        place: { at: 'field', field: 'servers' },
        text: 'No access to the sentry system — remove it',
      },
    ],
    // unknown code and network
    [
      // never the key, never the server text without its language mark.
      'an unmapped refusal shows the server text inside lang="en" within the Russian phrase',
      () =>
        libraryError(
          refusal(409, 'SOMETHING_NEW', undefined, 'Something odd'),
          { where: 'editor' },
        ),
      {
        place: { at: 'form' },
        text: 'Couldn\'t save: <span lang="en">Something odd</span>',
      },
    ],
    // Memory screen «Not found»
    [
      'memory hidden: 404',
      () => isHiddenFromViewer(refusal(404, 'RECORD_NOT_FOUND')),
      true,
    ],
    [
      'memory hidden: 403 MEMORY_FORBIDDEN',
      () => isHiddenFromViewer(refusal(403, 'MEMORY_FORBIDDEN')),
      true,
    ],
    [
      'memory not hidden: 403 ADMIN_REQUIRED',
      () => isHiddenFromViewer(refusal(403, 'ADMIN_REQUIRED')),
      false,
    ],
  ])('%s', (_, run, expected) => {
    expect(run()).toEqual(expected);
  });
});
