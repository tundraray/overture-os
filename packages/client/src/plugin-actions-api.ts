import {
  AppFunctionResultSchema,
  PluginActionsSchema,
  type ActionCallBody,
  type AppFunctionResult,
  type PluginActions,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

/** The actions of the shipped plugins and the presses of their buttons in a conversation. */
export const pluginActionsApi = {
  /** Every shipped plugin with its actions. */
  list: (): Promise<PluginActions[]> =>
    apiRequest({
      path: '/api/plugin-actions',
      schema: PluginActionsSchema.array(),
    }),
  /** Runs an action and answers its value once it has ended. */
  press: (threadId: string, body: ActionCallBody): Promise<AppFunctionResult> =>
    apiRequest({
      path: `/api/threads/${encodeURIComponent(threadId)}/actions`,
      method: 'POST',
      body,
      schema: AppFunctionResultSchema,
    }),
};
