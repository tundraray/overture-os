import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import {
  blockState,
  failedCall,
  succeededCall,
  type BlockQuery,
  type BlockState,
  type CallOutcome,
  type CallPlace,
} from './call-outcome';

const routeError = (
  fields: Omit<
    ConstructorParameters<typeof ApiRequestError>[0],
    'method' | 'path'
  >,
) =>
  new ApiRequestError({ method: 'GET', path: '/api/apps/app-1/x', ...fields });

const PLACE: CallPlace = {
  statement: 'logs',
  call: 'mcp__logs__search_logs',
};

const placed = (outcome: CallOutcome, place = PLACE) => ({
  ...outcome,
  ...place,
});

const settled = (outcome: CallOutcome, place = PLACE): BlockQuery => ({
  loading: false,
  outcome: placed(outcome, place),
  interval: false,
});

const refusal = (reason: string) =>
  failedCall(
    routeError({
      kind: 'http',
      status: 409,
      code: 'MCP_APP_REFUSED',
      reason,
      tool: 'mcp__logs__search_logs',
    }),
  );

const functionFailure = (reason: string, text: string | null) =>
  failedCall(
    routeError({
      kind: 'http',
      status: 422,
      code: 'APP_FUNCTION_FAILED',
      reason,
      text,
      timeoutSeconds: 10,
    }),
  );

const toolResult = (isError: boolean, text = 'index is closed') =>
  succeededCall(
    {
      content: [{ type: 'text', text }],
      isError,
    },
    true,
  );

// A refusal of rights must not look like empty data, nor a limit like a generic error.
describe('blockState', () => {
  it.each<{
    name: string;
    queries: BlockQuery[];
    values?: unknown[];
    shown?: boolean;
    expected: BlockState;
  }>([
    {
      name: 'a refusal of rights names the tool without its server prefix',
      queries: [settled(refusal('no_access'))],
      expected: {
        ...PLACE,
        kind: 'refused',
        reason: 'no_access',
        tool: 'search_logs',
      },
    },
    {
      name: 'an app gone for the viewer is no failure of the block: the whole screen says so',
      queries: [
        settled(
          failedCall(
            routeError({
              kind: 'not_found',
              status: 404,
              code: 'RECORD_NOT_FOUND',
            }),
          ),
        ),
      ],
      expected: { kind: 'loading' },
    },
    {
      name: 'a version the viewer has not consented to is no refusal of rights: the consent screen comes back',
      queries: [
        settled(
          failedCall(
            routeError({
              kind: 'http',
              status: 403,
              code: 'APP_CONSENT_REQUIRED',
            }),
          ),
        ),
      ],
      expected: { kind: 'loading' },
    },
    {
      name: 'a function stopped by its time limit',
      queries: [settled(functionFailure('timeout', null))],
      expected: {
        ...PLACE,
        kind: 'limit',
        reason: 'timeout',
        timeoutSeconds: 10,
      },
    },
    {
      name: "a function's own error gives its message",
      queries: [settled(functionFailure('exception', 'x is undefined'))],
      expected: { ...PLACE, kind: 'error', reason: { text: 'x is undefined' } },
    },
    {
      name: 'a tool result with isError gives its text',
      queries: [settled(toolResult(true))],
      values: [{}],
      expected: {
        ...PLACE,
        kind: 'error',
        reason: { text: 'index is closed' },
      },
    },
    {
      name: 'a refusal outweighs an error of another query and keeps its own place',
      queries: [
        settled(failedCall(routeError({ kind: 'network' })), {
          statement: 'errors',
          call: 'errorsByService',
        }),
        settled(refusal('no_access')),
      ],
      expected: {
        ...PLACE,
        kind: 'refused',
        reason: 'no_access',
        tool: 'search_logs',
      },
    },
    {
      name: 'success with null and empty lists is empty',
      queries: [settled(succeededCall([], false))],
      values: [null, []],
      expected: { kind: 'empty', reloading: false },
    },
    {
      name: 'success with data',
      queries: [settled(toolResult(false))],
      values: [[{ id: '1' }], null],
      expected: { kind: 'data', reloading: false },
    },
  ])('$name', ({ queries, values = [], shown = false, expected }) => {
    expect(blockState({ queries, values, shown })).toEqual(expected);
  });
});
