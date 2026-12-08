import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/lib/api/api-request';
import { testTranslator } from '@/test/intl';
import { render } from '@/test/render';
import {
  describeLibraryError,
  describeRefusal,
  isHiddenFromViewer,
  type LibraryErrorContext,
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

/** 409 `START_REFUSED` as `apiRequest` builds it, with the body's refused model. */
const startRefused = (reason: string, model: string | null): ApiRequestError =>
  new ApiRequestError({
    kind: 'http',
    method: 'POST',
    path: '/api/agents/a1/restart',
    status: 409,
    code: 'START_REFUSED',
    reason,
    bodyMessage: 'Start refused',
    model,
  });

/** A trainer's conversation refused a message or a retry (trainer-continue design-server.md, Contract Definitions). */
const trainerRefusal = (
  status: number,
  code: string,
  reason?: string,
): ApiRequestError =>
  new ApiRequestError({
    kind: 'http',
    method: 'POST',
    path: '/api/threads/t1/messages',
    status,
    code,
    reason,
    ...(code === 'TEST_RUN_RUNNING' && {
      testRun: { id: 'run-1', title: 'Invoice triage' },
    }),
  });

const RUNNING_LINK =
  '<a class="underline underline-offset-2" href="/chat/run-1">Invoice triage</a>';

const network = new ApiRequestError({
  kind: 'network',
  method: 'POST',
  path: '/api/threads/t1/messages',
});

const NOT_FOUND =
  "This agent or deep agent doesn't exist: it was deleted, closed to you, or the link is wrong.";

/** A library error as the page shows it: its text as markup, so the server text's language mark is seen. */
type Shown = Omit<LibraryErrorText, 'text'> & { text: string };

type Outcome = Shown | RefusalText | string | boolean | null;

const markup = (text: ReactNode): string => render(text).container.innerHTML;

const libraryError = (
  error: unknown,
  context: LibraryErrorContext,
): Shown | null => {
  const described = describeLibraryError(t, error, context);
  return described === null
    ? null
    : { ...described, text: markup(described.text) };
};

// Catches: the same code in another place reads the same line; the model of a refusal taken from the call's arguments;
// «Not found» on any 403, or an error instead of «Not found» on the memory 403 (self-learning ME-04).
describe('describeLibraryError, describeRefusal and isHiddenFromViewer (design-web.md; DC-10, DC-11, Flow 2)', () => {
  it.each<[string, () => Outcome, Outcome]>([
    // 404 RECORD_NOT_FOUND: the record page gives way to RV-02; a message with a chip names the record unavailable
    [
      '404 on the record page → RV-02',
      () =>
        libraryError(refusal(404, 'RECORD_NOT_FOUND'), {
          where: 'record_page',
        }),
      { place: { at: 'screen' }, text: NOT_FOUND, open: false },
    ],
    [
      '404 on a message with a deep agent chip → MC-16 under the field',
      () =>
        libraryError(refusal(404, 'RECORD_NOT_FOUND'), {
          where: 'message',
          kind: 'deep_agent',
        }),
      {
        place: { at: 'composer' },
        text: "The deep agent isn't available: it was deleted or closed to you",
        open: false,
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
        open: false,
      },
    ],
    [
      '409 conflict in the panel without fields → MC-10 of the administrator',
      () =>
        libraryError(refusal(409, 'RECORD_VERSION_CONFLICT'), {
          where: 'panel',
          admin: true,
        }),
      {
        place: { at: 'conflict' },
        text: 'Changes were already saved in another window.',
        open: false,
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
        open: false,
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
        open: false,
      },
    ],
    [
      'name taken, system',
      () =>
        libraryError(refusal(409, 'RECORD_NAME_TAKEN', 'system'), {
          where: 'editor',
          kind: 'agent',
          name: 'Chat',
        }),
      {
        place: { at: 'field', field: 'name' },
        text: "That's the name of a company agent — choose another name",
        open: false,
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
        open: false,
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
        open: false,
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
        open: false,
      },
    ],
    [
      '422 agent_not_visible → the field «Can start»',
      () =>
        libraryError(
          refusal(
            422,
            'RECORD_REJECTED',
            'agent_not_visible',
            'Record is rejected',
          ),
          {
            where: 'editor',
          },
        ),
      {
        place: { at: 'field', field: 'agents' },
        text: 'Couldn\'t save: <span lang="en">Record is rejected</span>',
        open: false,
      },
    ],
    [
      '422 holder_not_found (and builtin) → the panel form',
      () =>
        libraryError(
          refusal(
            422,
            'RECORD_REJECTED',
            'holder_not_found',
            'Record is rejected',
          ),
          { where: 'panel' },
        ),
      {
        place: { at: 'form' },
        text: 'Couldn\'t save: <span lang="en">Record is rejected</span>',
        open: false,
      },
    ],
    // 409 START_REFUSED at «Start over» and on a new conversation's first message
    [
      'START_REFUSED by model at «Start over», own agent',
      () =>
        libraryError(
          startRefused('model_not_allowed', 'anthropic/claude-sonnet-5-5'),
          {
            where: 'restart',
            kind: 'agent',
            own: true,
          },
        ),
      {
        place: { at: 'notice' },
        text: "The Sonnet model isn't available to you — the agent didn't start. Open it and choose another model",
        open: true,
      },
    ],
    [
      'START_REFUSED by model at «Start over», a colleague’s deep agent',
      () =>
        libraryError(
          startRefused('model_not_allowed', 'anthropic/claude-sonnet-5-5'),
          {
            where: 'restart',
            kind: 'deep_agent',
            own: false,
          },
        ),
      {
        place: { at: 'notice' },
        text: "The Sonnet model isn't available to you — the deep agent didn't start. Copy it to yourself — the copy gets your model",
        open: true,
      },
    ],
    [
      'START_REFUSED record_unavailable at «Start over»',
      () =>
        libraryError(startRefused('record_unavailable', null), {
          where: 'restart',
          kind: 'agent',
          own: true,
        }),
      {
        place: { at: 'notice' },
        text: "The agent isn't available: it was deleted or closed to you",
        open: false,
      },
    ],
    [
      'START_REFUSED on the first message with the model → «chat», no «Open»',
      () =>
        libraryError(
          startRefused('model_not_allowed', 'anthropic/claude-haiku-5-5'),
          { where: 'first_message' },
        ),
      {
        place: { at: 'composer' },
        text: "The Haiku model isn't available to you — the chat didn't start",
        open: false,
      },
    ],
    [
      'START_REFUSED on the first message without the model → MC-27',
      () =>
        libraryError(startRefused('model_not_allowed', null), {
          where: 'first_message',
        }),
      null,
    ],
    // model-providers DC-5, MP-09: a provider or default-model refusal names its reason (MC-11, MC-12)
    [
      'START_REFUSED model_not_configured on the first message → MC-11 under the field',
      () =>
        libraryError(startRefused('model_not_configured', null), {
          where: 'first_message',
        }),
      {
        place: { at: 'composer' },
        text: 'No chat model is set up. Contact your Overture OS administrator.',
        open: false,
      },
    ],
    [
      'START_REFUSED provider_disabled on the first message → MC-11 with the model',
      () =>
        libraryError(
          startRefused('provider_disabled', 'anthropic/claude-haiku-5-5'),
          { where: 'first_message' },
        ),
      {
        place: { at: 'composer' },
        text: "The Haiku model's provider is turned off. Contact your Overture OS administrator.",
        open: false,
      },
    ],
    [
      'START_REFUSED provider_key_missing at «Start over» → MC-12 with «Open»',
      () =>
        libraryError(
          startRefused('provider_key_missing', 'anthropic/claude-sonnet-5-5'),
          {
            where: 'restart',
            kind: 'deep_agent',
            own: false,
          },
        ),
      {
        place: { at: 'notice' },
        text: "The Sonnet model's provider has no key — the deep agent didn't start",
        open: true,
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
        open: false,
      },
    ],
    [
      'network in a form or at «Start over»',
      () => libraryError(network, { where: 'share' }),
      {
        place: { at: 'form' },
        text: "Couldn't save: no connection to the server",
        open: false,
      },
    ],
    [
      'network on a message → MC-27',
      () => libraryError(network, { where: 'message', kind: 'agent' }),
      null,
    ],
    [
      '5xx on a message → MC-27',
      () => libraryError(refusal(500, 'INTERNAL'), { where: 'message' }),
      null,
    ],
    // trainer-continue MC-3 (DC-5, DC-6, DC-7): a trainer's conversation refused a message or a retry. Catches: a
    // revival refusal read as the general failure, a retry that says "send", a working or test-run conversation read as a
    // deleted agent.
    ...(
      [
        [
          '403 TRAINING_FORBIDDEN',
          403,
          'TRAINING_FORBIDDEN',
          undefined,
          'your role can no longer train this agent.',
        ],
        [
          '409 SELF_LEARNING_OFF',
          409,
          'SELF_LEARNING_OFF',
          undefined,
          'self-learning is off for this agent.',
        ],
        [
          '409 TRAINING_RUNNING',
          409,
          'TRAINING_RUNNING',
          undefined,
          'training “Invoice bot” is in progress — continue after it.',
        ],
        [
          '409 TEST_RUN_RUNNING',
          409,
          'TEST_RUN_RUNNING',
          undefined,
          `check “${RUNNING_LINK}” is already running — wait for its result or stop it.`,
        ],
      ] as const
    ).flatMap(
      ([row, status, code, reason, why]): [
        string,
        () => Outcome,
        Outcome,
      ][] => [
        [
          `${row} on a message → MC-3 under the field`,
          () =>
            libraryError(trainerRefusal(status, code, reason), {
              where: 'message',
              name: 'Invoice bot',
            }),
          {
            place: { at: 'composer' },
            text: `Couldn't send: ${why}`,
            open: false,
          },
        ],
        [
          `${row} on a retry → MC-3 under «Try again»`,
          () =>
            libraryError(trainerRefusal(status, code, reason), {
              where: 'retry',
              name: 'Invoice bot',
            }),
          {
            place: { at: 'retry' },
            text: `Couldn't retry: ${why}`,
            open: false,
          },
        ],
      ],
    ),
    [
      '409 TRAINER_NOT_ACCEPTING agent_deleted on a message → MC-3 «the agent was deleted»',
      () =>
        libraryError(
          trainerRefusal(409, 'TRAINER_NOT_ACCEPTING', 'agent_deleted'),
          { where: 'message' },
        ),
      {
        place: { at: 'composer' },
        text: "Couldn't send: the agent was deleted.",
        open: false,
      },
    ],
    [
      '409 TRAINER_NOT_ACCEPTING working on a message → MC-27',
      () =>
        libraryError(trainerRefusal(409, 'TRAINER_NOT_ACCEPTING', 'working'), {
          where: 'message',
        }),
      null,
    ],
    [
      '409 TRAINER_NOT_ACCEPTING test_run on a message → MC-27',
      () =>
        libraryError(trainerRefusal(409, 'TRAINER_NOT_ACCEPTING', 'test_run'), {
          where: 'message',
        }),
      null,
    ],
    [
      '409 TRAINER_NOT_ACCEPTING agent_deleted on a retry → no line: the re-read view closes the conversation',
      () =>
        libraryError(
          trainerRefusal(409, 'TRAINER_NOT_ACCEPTING', 'agent_deleted'),
          { where: 'retry' },
        ),
      null,
    ],
    [
      '409 TEST_RUN_RUNNING on a message for the trainer → create-and-test MC-3 with the running link',
      () =>
        libraryError(trainerRefusal(409, 'TEST_RUN_RUNNING'), {
          where: 'test_run',
        }),
      {
        place: { at: 'composer' },
        text: `A test run “${RUNNING_LINK}” is already running — wait for its result or stop it.`,
        open: false,
      },
    ],
    [
      'network on a retry → MC-7',
      () => libraryError(network, { where: 'retry' }),
      null,
    ],
    // tool refusals: the model comes from `refusalDetail`
    [
      'refusal record_unavailable',
      () =>
        describeRefusal(t, 'record_unavailable', {
          tool: 'start_agent',
          kind: 'agent',
          model: null,
          recordId: 'r1',
          own: true,
        }),
      {
        text: "The agent isn't available: it was deleted or closed to you",
        action: null,
      },
    ],
    [
      'refusal model_not_allowed of an own agent',
      () =>
        describeRefusal(t, 'model_not_allowed', {
          tool: 'start_agent',
          kind: 'agent',
          model: 'anthropic/claude-opus-5-5',
          recordId: 'r1',
          own: true,
        }),
      {
        text: "The Opus model isn't available to you — the agent didn't start. Open it and choose another model",
        action: { label: 'Open', recordId: 'r1' },
      },
    ],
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
      'refusal tools_not_supported → MC-12 with «Open»',
      () =>
        describeRefusal(t, 'tools_not_supported', {
          tool: 'start_agent',
          kind: 'agent',
          model: 'anthropic/claude-haiku-5-5',
          recordId: 'r1',
          own: true,
        }),
      {
        text: "The Haiku model can't call tools — the agent didn't start",
        action: { label: 'Open', recordId: 'r1' },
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
      'refusal model_not_configured → MC-12 without a model',
      () =>
        describeRefusal(t, 'model_not_configured', {
          tool: 'start_deep_agent',
          kind: 'deep_agent',
          model: null,
          recordId: 'w1',
          own: false,
        }),
      {
        text: "No model is set up — the deep agent didn't start",
        action: { label: 'Open', recordId: 'w1' },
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
    [
      'memory not hidden: 500',
      () => isHiddenFromViewer(refusal(500, 'INTERNAL')),
      false,
    ],
  ])('%s', (_, run, expected) => {
    expect(run()).toEqual(expected);
  });
});
