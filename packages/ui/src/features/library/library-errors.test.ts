import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import { render, testTranslator } from '../../test-support';

import {
  describeLibraryError,
  describeRefusal,
  isHiddenFromViewer,
  type LibraryErrorText,
  type RefusalText,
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

const network = new ApiRequestError({
  kind: 'network',
  method: 'POST',
  path: '/api/threads/t1/messages',
});

/** A library error as the page shows it: its text as markup, so the server text's language mark is seen. */
type Shown = Omit<LibraryErrorText, 'text'> & { text: string };

type Outcome = Shown | RefusalText | string | boolean | null;

const markup = (text: ReactNode): string => render(text).container.innerHTML;

const libraryError = (
  error: unknown,
  context: Parameters<typeof describeLibraryError>[2],
): Shown => {
  const described = describeLibraryError(t, error, context);
  return { ...described, text: markup(described.text) };
};

// Catches: a refusal shown at the wrong place of the form; the model of a refusal taken from the call's arguments;
// «Not found» on any 403, or an error instead of «Not found» on the memory 403.
describe('describeLibraryError, describeRefusal and isHiddenFromViewer', () => {
  it.each<[string, () => Outcome, Outcome]>([
    [
      '404 in the editor → the page gives way to «Not found»',
      () => libraryError(refusal(404, 'RECORD_NOT_FOUND'), { where: 'editor' }),
      {
        place: { at: 'screen' },
        text: "This agent or deep agent doesn't exist: it was deleted, closed to you, or the link is wrong.",
      },
    ],
    // 409 RECORD_VERSION_CONFLICT: MC-10, user and administrator wording
    [
      '409 conflict in the user editor → MC-10 with the changed fields',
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
    // deep-agents MC-29: in the panel an administrator's own names are the system records'.
    [
      'name taken, own, in the panel',
      () =>
        libraryError(refusal(409, 'RECORD_NAME_TAKEN', 'own'), {
          where: 'editor',
          admin: true,
          kind: 'agent',
          name: 'Summary',
        }),
      {
        place: { at: 'field', field: 'name' },
        text: 'Name taken: the company already has “Summary”',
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
    [
      '422 all_servers_not_allowed → the field «Systems»',
      () =>
        libraryError(
          refusal(
            422,
            'RECORD_REJECTED',
            'all_servers_not_allowed',
            'Record is rejected',
          ),
          {
            where: 'editor',
          },
        ),
      {
        place: { at: 'field', field: 'servers' },
        text: 'Couldn\'t save: <span lang="en">Record is rejected</span>',
      },
    ],
    [
      '422 model_not_allowed → the field «Model»',
      () =>
        libraryError(refusal(422, 'RECORD_REJECTED', 'model_not_allowed'), {
          where: 'editor',
          model: 'anthropic/claude-opus-5-5',
        }),
      {
        place: { at: 'field', field: 'model' },
        text: "The Opus model isn't available to you — choose another",
      },
    ],
    // unknown code and network
    [
      // UC-5 (AC-05.1, AC-05.2, DC-6): never the key, never the server text without its language mark.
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
    [
      'network in a form',
      () => libraryError(network, { where: 'share' }),
      {
        place: { at: 'form' },
        text: "Couldn't save: no connection to the server",
      },
    ],
    // tool refusals: the model comes from `refusalDetail`
    [
      'refusal model_not_allowed of a colleague’s deep agent',
      () =>
        describeRefusal(t, 'model_not_allowed', {
          tool: 'start_deep_agent',
          kind: 'deep_agent',
          model: 'anthropic/claude-sonnet-5-5',
          recordId: 'w1',
          own: false,
        }),
      {
        text: "The Sonnet model isn't available to you — the deep agent didn't start. Copy it to yourself — the copy gets your model",
        action: { label: 'Open', recordId: 'w1' },
      },
    ],
    [
      'refusal run_limit',
      () =>
        describeRefusal(t, 'run_limit', {
          tool: 'start_agent',
          kind: 'agent',
          model: null,
          recordId: null,
          own: true,
        }),
      { text: 'Call limit reached', action: null },
    ],
    [
      'refusal provider_missing → MC-12 with «Open»',
      () =>
        describeRefusal(t, 'provider_missing', {
          tool: 'start_agent',
          kind: 'agent',
          model: 'anthropic/claude-opus-5-5',
          recordId: 'r1',
          own: true,
        }),
      {
        text: "The Opus model's provider isn't set up — the agent didn't start",
        action: { label: 'Open', recordId: 'r1' },
      },
    ],
    [
      'refusal invalid_arguments of start_deep_agent → the platform text',
      () =>
        describeRefusal(t, 'invalid_arguments', {
          tool: 'start_deep_agent',
          kind: 'deep_agent',
          model: null,
          recordId: null,
          own: true,
        }),
      null,
    ],
    // Memory screen «Not found» (self-learning UXRD ME-04)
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
