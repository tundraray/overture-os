import { z } from 'zod';
import type { McpClientLike } from '@openuidev/react-lang';
import {
  AppConsentStateSchema,
  AppFunctionResultSchema,
  AppPathSegmentSchema,
  AppStoreOperationSchema,
  AppStoreRecordSchema,
  McpAppToolResultSchema,
  StoreCreateArgsSchema,
  StoreDeleteArgsSchema,
  StoreListArgsSchema,
  StoreUpdateArgsSchema,
  type AppCallBody,
  type AppConsentBody,
  type AppConsentState,
  type AppFunctionResult,
  type AppStoreOperation,
  type AppStoreRecord,
  type McpAppToolResult,
  type StoreCreateArgs,
  type StoreDeleteArgs,
  type StoreListArgs,
  type StoreUpdateArgs,
} from '@overture-os/contracts';
import { apiRequest, describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import type { CallLog } from './call-log';
import { failedCall, succeededCall } from './call-outcome';

/**
 * The routes of an open app: one function per route, each one `apiRequest` parsed by the contract schema. The
 * rights are the viewer's, taken by the server from the session.
 */

const appRoute = (appId: string): string =>
  `/api/apps/${encodeURIComponent(appId)}`;
const collectionRoute = (appId: string, collection: string): string =>
  `${appRoute(appId)}/collections/${encodeURIComponent(collection)}`;
const recordRoute = (appId: string, collection: string, id: string): string =>
  `${collectionRoute(appId, collection)}/${encodeURIComponent(id)}`;
/** The route of a collection's records with the query of the list: `where` goes as its JSON text. */
const listRoute = (
  appId: string,
  { collection, where, orderBy, order }: StoreListArgs,
): string => {
  const params = new URLSearchParams();
  if (where !== undefined) params.set('where', JSON.stringify(where));
  if (orderBy !== undefined) params.set('orderBy', orderBy);
  if (order !== undefined) params.set('order', order);
  const route = collectionRoute(appId, collection);
  return params.size === 0 ? route : `${route}?${params.toString()}`;
};

export const appsApi = {
  /** Whether the viewer consented to the app's active version. */
  consentState: (appId: string): Promise<AppConsentState> =>
    apiRequest({
      path: `${appRoute(appId)}/consent`,
      schema: AppConsentStateSchema,
    }),
  /** The viewer consents to the version of the app he saw. */
  consent: (appId: string, version: number): Promise<AppConsentState> =>
    apiRequest({
      path: `${appRoute(appId)}/consent`,
      method: 'POST',
      body: { version } satisfies AppConsentBody,
      schema: AppConsentStateSchema,
    }),
  listRecords: (
    appId: string,
    args: StoreListArgs,
  ): Promise<AppStoreRecord[]> =>
    apiRequest({
      path: listRoute(appId, args),
      schema: z.array(AppStoreRecordSchema),
    }),
  createRecord: (
    appId: string,
    { collection, data }: StoreCreateArgs,
  ): Promise<AppStoreRecord> =>
    apiRequest({
      path: collectionRoute(appId, collection),
      method: 'POST',
      body: { data },
      schema: AppStoreRecordSchema,
    }),
  /** The fields of `data` replace the record's fields of the same names; the others stay. */
  updateRecord: (
    appId: string,
    { collection, id, data }: StoreUpdateArgs,
  ): Promise<AppStoreRecord> =>
    apiRequest({
      path: recordRoute(appId, collection, id),
      method: 'PATCH',
      body: { data },
      schema: AppStoreRecordSchema,
    }),
  deleteRecord: (
    appId: string,
    { collection, id }: StoreDeleteArgs,
  ): Promise<void> =>
    apiRequest({
      path: recordRoute(appId, collection, id),
      method: 'DELETE',
    }),
  /** Runs a function of the app's current version with the arguments as its `input`. */
  runFunction: (
    appId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<AppFunctionResult> =>
    apiRequest({
      path: `${appRoute(appId)}/code/${encodeURIComponent(name)}`,
      method: 'POST',
      body: { args } satisfies AppCallBody,
      schema: AppFunctionResultSchema,
    }),
  /** Calls a read-only MCP tool `mcp__<server>__<tool>` with the viewer's rights. */
  callTool: (
    appId: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<McpAppToolResult> =>
    apiRequest({
      path: `${appRoute(appId)}/tools/${encodeURIComponent(tool)}`,
      method: 'POST',
      body: { args } satisfies AppCallBody,
      schema: McpAppToolResultSchema,
    }),
};

/** The answers that refuse a call for what it asks, not for a fault: logged as refused. */
const REFUSAL_CODES: ReadonlySet<string> = new Set([
  'MCP_APP_REFUSED',
  'RECORD_NOT_FOUND',
  'APP_RECORD_NOT_FOUND',
  'APP_FUNCTION_NOT_FOUND',
  'VALIDATION_FAILED',
  'APP_CONSENT_REQUIRED',
]);

/** What a call of the program is by its name: a store operation, a function of this version, or else an MCP tool. */
type CallKind =
  | { kind: 'store'; operation: AppStoreOperation }
  | { kind: 'function' }
  | { kind: 'tool' };

function callKindOf(
  name: string,
  functionNames: ReadonlySet<string>,
): CallKind {
  const operation = AppStoreOperationSchema.safeParse(name);
  if (operation.success) return { kind: 'store', operation: operation.data };
  return functionNames.has(name) ? { kind: 'function' } : { kind: 'tool' };
}

/**
 * The value a program's Query or Mutation gets for a call. An MCP tool's name the server checks; here it is only
 * kept from changing the route.
 */
function callValue(
  appId: string,
  call: CallKind,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (call.kind) {
    case 'function':
      return appsApi.runFunction(appId, name, args).then(({ value }) => value);
    case 'tool':
      return appsApi.callTool(appId, AppPathSegmentSchema.parse(name), args);
    case 'store':
      switch (call.operation) {
        case 'store_list':
          return appsApi.listRecords(appId, StoreListArgsSchema.parse(args));
        case 'store_create':
          return appsApi.createRecord(appId, StoreCreateArgsSchema.parse(args));
        case 'store_update':
          return appsApi.updateRecord(appId, StoreUpdateArgsSchema.parse(args));
        case 'store_delete':
          return appsApi
            .deleteRecord(appId, StoreDeleteArgsSchema.parse(args))
            .then(() => null);
      }
  }
}

/**
 * The call client of one open app: the renderer's tool provider for the program's Query and Mutation, and the web's
 * own writes of a record list's row. Each call's outcome goes to the app's call log. A failed call is logged once,
 * here, without its arguments or data, and rethrown.
 *
 * It has the shape of an MCP client because that is the renderer's provider for calls by any name; the renderer
 * unwraps an MCP answer, so the value travels as its `structuredContent` and reaches the program as it is.
 */
export function appCallClient({
  appId,
  functionNames,
  log,
}: {
  appId: string;
  functionNames: readonly string[];
  log: CallLog;
}): McpClientLike {
  const functions = new Set(functionNames);
  return {
    async callTool({ name, arguments: args = {} }) {
      const call = callKindOf(name, functions);
      const write = call.kind === 'store' && call.operation !== 'store_list';
      const { record } = log.getState();
      try {
        const value = await callValue(appId, call, name, args);
        record({
          name,
          args,
          write,
          outcome: succeededCall(value, call.kind === 'tool'),
        });
        return { content: [], structuredContent: value };
      } catch (error) {
        record({ name, args, write, outcome: failedCall(error) });
        const { status, code } = describeApiError(error);
        const fields = { appId, call: name, status, code };
        if (
          error instanceof z.ZodError ||
          (code !== undefined && REFUSAL_CODES.has(code))
        )
          logger.warn('apps: call refused', fields);
        else logger.error('apps: call failed', { ...fields, error });
        throw error;
      }
    },
  };
}
