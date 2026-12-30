import { z } from 'zod';
import {
  AppConsentStateSchema,
  AppFunctionResultSchema,
  AppStoreRecordSchema,
  McpAppToolResultSchema,
  type AppCallBody,
  type AppConsentBody,
  type AppConsentState,
  type AppFunctionCallBody,
  type AppFunctionResult,
  type AppStoreRecord,
  type McpAppToolResult,
  type StoreCreateArgs,
  type StoreDeleteArgs,
  type StoreListArgs,
  type StoreUpdateArgs,
} from '@overture-os/contracts';
import { apiRequest } from './api-request';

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
  /**
   * Runs a function of the app's current version with the arguments as its `input`; `threadId` — the conversation the
   * tab of a plugin's app is open in.
   */
  runFunction: (
    appId: string,
    name: string,
    { args, threadId }: AppFunctionCallBody,
  ): Promise<AppFunctionResult> =>
    apiRequest({
      path: `${appRoute(appId)}/code/${encodeURIComponent(name)}`,
      method: 'POST',
      body: { args, threadId } satisfies AppFunctionCallBody,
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
