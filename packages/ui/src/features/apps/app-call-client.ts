import { z } from 'zod';
import type { McpClientLike } from '@openuidev/react-lang';
import {
  AppPathSegmentSchema,
  AppStoreOperationSchema,
  StoreCreateArgsSchema,
  StoreDeleteArgsSchema,
  StoreListArgsSchema,
  StoreUpdateArgsSchema,
  type AppStoreOperation,
} from '@overture-os/contracts';
import { appsApi, describeApiError } from '@overture-os/client';
import type { AppLogger } from '../../app-platform';
import type { CallLog } from './call-log';
import { failedCall, succeededCall } from './call-outcome';
import { PluginCallError, type PluginCalls } from './plugin-calls';

/** The answers that refuse a call for what it asks, not for a fault: logged as refused. */
const REFUSAL_CODES: ReadonlySet<string> = new Set([
  'MCP_APP_REFUSED',
  'RECORD_NOT_FOUND',
  'APP_RECORD_NOT_FOUND',
  'APP_FUNCTION_NOT_FOUND',
  'ACTION_NOT_FOUND',
  'VALIDATION_FAILED',
  'APP_CONSENT_REQUIRED',
]);

/** What a call of the program is by its name: a store operation, an MCP tool, or else a function of the app. */
type CallKind =
  | { kind: 'store'; operation: AppStoreOperation }
  | { kind: 'function' }
  | { kind: 'tool' };

export function callKindOf(name: string): CallKind {
  const operation = AppStoreOperationSchema.safeParse(name);
  if (operation.success) return { kind: 'store', operation: operation.data };
  return { kind: name.startsWith('mcp__') ? 'tool' : 'function' };
}

/**
 * The value a program's Query or Mutation gets for a call. The name of a function or an MCP tool the server
 * checks; here it is only kept from changing the route.
 */
function callValue(
  appId: string,
  call: CallKind,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (call.kind) {
    case 'function':
      return appsApi
        .runFunction(appId, AppPathSegmentSchema.parse(name), { args })
        .then(({ value }) => value);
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
 * own writes of a record list's row. In a shipped plugin's app `plugin` runs them: a Mutation presses an action and a
 * Query reads. Each call's outcome goes to the app's call log. A failed call is logged once,
 * here, without its arguments or data, and rethrown.
 *
 * It has the shape of an MCP client because that is the renderer's provider for calls by any name; the renderer
 * unwraps an MCP answer, so the value travels as its `structuredContent` and reaches the program as it is.
 */
export function appCallClient({
  appId,
  plugin,
  log,
  logger,
}: {
  appId: string;
  plugin: PluginCalls | null;
  log: CallLog;
  logger: AppLogger;
}): McpClientLike {
  return {
    async callTool({ name, arguments: args = {} }) {
      // Before any await: a control takes the last started call for the one its step has just made.
      const started = log.getState().start(name, args);
      const call = callKindOf(name);
      try {
        const value = await (plugin === null
          ? callValue(appId, call, name, args)
          : plugin(name, args, started.claimedBy));
        started.end(succeededCall(value, call.kind === 'tool'));
        return { content: [], structuredContent: value };
      } catch (error) {
        started.end(
          error instanceof PluginCallError ? error.outcome : failedCall(error),
        );
        const { status, code } = describeApiError(error);
        const fields = { appId, call: name, status, code };
        if (
          error instanceof z.ZodError ||
          (error instanceof PluginCallError && error.refused) ||
          (code !== undefined && REFUSAL_CODES.has(code))
        )
          logger.warn('apps: call refused', fields);
        else logger.error('apps: call failed', { ...fields, error });
        throw error;
      }
    },
  };
}
