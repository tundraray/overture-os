import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/lib/api/api-request';
import {
  blockState,
  failedCall,
  succeededCall,
  type BlockQuery,
  type BlockState,
} from './call-outcome';

const routeError = (
  fields: Omit<
    ConstructorParameters<typeof ApiRequestError>[0],
    'method' | 'path'
  >,
) =>
  new ApiRequestError({ method: 'GET', path: '/api/apps/app-1/x', ...fields });

const settled = (
  outcome: BlockQuery['outcome'],
  interval = false,
): BlockQuery => ({ loading: false, outcome, interval });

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

const toolResult = (isError: boolean) =>
  succeededCall(
    {
      content: [{ type: 'text', text: 'index is closed' }],
      isError,
    },
    true,
  );

// A refusal of rights must not look like empty data, nor a limit like a generic error; a block whose query reads a
// failed one shows the source's state.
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
      expected: { kind: 'limit', reason: 'timeout', timeoutSeconds: 10 },
    },
    {
      name: 'a function stopped by its memory limit',
      queries: [settled(functionFailure('memory', null))],
      expected: { kind: 'limit', reason: 'memory', timeoutSeconds: 10 },
    },
    {
      name: "a function's own error gives its message",
      queries: [settled(functionFailure('exception', 'x is undefined'))],
      expected: { kind: 'error', reason: { text: 'x is undefined' } },
    },
    {
      name: 'a tool result with isError gives its text',
      queries: [settled(toolResult(true))],
      values: [{}],
      expected: { kind: 'error', reason: { text: 'index is closed' } },
    },
    {
      name: 'a missing function',
      queries: [
        settled(
          failedCall(
            routeError({
              kind: 'not_found',
              status: 404,
              code: 'APP_FUNCTION_NOT_FOUND',
            }),
          ),
        ),
      ],
      expected: { kind: 'error', reason: { cause: 'function_not_found' } },
    },
    {
      name: 'a server that did not answer',
      queries: [
        settled(
          failedCall(
            routeError({
              kind: 'http',
              status: 502,
              code: 'MCP_APP_FAILED',
              reason: 'transport_failure',
            }),
          ),
        ),
      ],
      expected: { kind: 'error', reason: { cause: 'server_down' } },
    },
    {
      name: 'no network',
      queries: [settled(failedCall(routeError({ kind: 'network' })))],
      expected: { kind: 'error', reason: { cause: 'network' } },
    },
    {
      name: 'a query reading a refused source shows the refusal',
      queries: [
        settled(refusal('no_access')),
        { loading: false, outcome: undefined, interval: false },
      ],
      expected: {
        kind: 'refused',
        reason: 'no_access',
        tool: 'search_logs',
      },
    },
    {
      name: 'a refusal outweighs an error of another query',
      queries: [
        settled(failedCall(routeError({ kind: 'network' }))),
        settled(refusal('no_access')),
      ],
      expected: {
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
    {
      name: 'the first load',
      queries: [{ loading: true, outcome: undefined, interval: false }],
      values: [null],
      expected: { kind: 'loading' },
    },
    {
      name: 'a retry after a failure loads again',
      queries: [
        { loading: true, outcome: refusal('no_access'), interval: false },
      ],
      expected: { kind: 'loading' },
    },
    {
      name: 'new arguments after a filter change show the indicator',
      queries: [{ loading: true, outcome: undefined, interval: true }],
      values: [[{ id: '1' }]],
      shown: true,
      expected: { kind: 'data', reloading: true },
    },
    {
      name: 'a re-read of a query without an interval shows the indicator',
      queries: [
        { loading: true, outcome: succeededCall([], false), interval: false },
      ],
      values: [[{ id: '1' }]],
      shown: true,
      expected: { kind: 'data', reloading: true },
    },
    {
      name: 'an interval tick with the same arguments is quiet',
      queries: [
        { loading: true, outcome: succeededCall([], false), interval: true },
      ],
      values: [[{ id: '1' }]],
      shown: true,
      expected: { kind: 'data', reloading: false },
    },
  ])('$name', ({ queries, values = [], shown = false, expected }) => {
    expect(blockState({ queries, values, shown })).toEqual(expected);
  });
});
