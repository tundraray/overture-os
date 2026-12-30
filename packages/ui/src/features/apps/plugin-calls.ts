'use client';

import { useMemo } from 'react';
import { useMessages, useTranslations } from 'use-intl';
import {
  AppPathSegmentSchema,
  AppsErrorCodeSchema,
  ToolRefusalReasonSchema,
  type PluginActions,
  type PluginActionsQuery,
} from '@overture-os/contracts';
import {
  appsApi,
  isApiRequestError,
  pressPluginAction,
  type EndedPress,
} from '@overture-os/client';
import { useShellServices } from '../../lib/shell/shell-services';
import { pluginName } from '../../plugin-action';
import {
  actionReasonText,
  missingProgram,
  type ActionReason,
} from '../../tool-reason';
import type { OnQueued } from './call-log';
import type { CallOutcome } from './call-outcome';

/** A shipped plugin whose app a tab shows, and where the tab is open. */
export type OpenPlugin = {
  actions: PluginActions;
  /** The conversation or the new chat as the server is asked about it. */
  place: PluginActionsQuery;
  /** The project of the conversation or of the new chat: `null` — outside projects, `undefined` — not known yet. */
  projectId: string | null | undefined;
  /** Reads the actions and what is available of them again. */
  reload: () => void;
};

/** A plugin's call that ended without a value; `refused` — for what it asked, not for a fault. */
export class PluginCallError extends Error {
  constructor(
    readonly outcome: CallOutcome,
    readonly refused: boolean,
  ) {
    super('A plugin call ended without a value');
  }
}

/** Runs a call of a plugin's program: a call a control claims is a press of the action, any other reads for the screen. */
export type PluginCalls = (
  name: string,
  args: Record<string, unknown>,
  claimedBy: () => OnQueued | null,
) => Promise<unknown>;

/** What the components of a plugin's app read of the plugin. */
export type PluginScreen = Pick<OpenPlugin, 'projectId' | 'reload'> & {
  /** Why a button that runs `action` does not work now; `null` — it works. */
  unavailable: (action: string) => string | null;
};

/** The plugin's side of its open app, in the page's language; `null` — a personal app. */
export function usePluginApp(
  plugin: OpenPlugin | null,
): { calls: PluginCalls; screen: PluginScreen } | null {
  const { live } = useShellServices();
  const { common } = useMessages();
  const t = useTranslations('apps.control');
  const tErrors = useTranslations('errors');
  const tChat = useTranslations('chat.tool');
  return useMemo(() => {
    if (plugin === null) return null;
    const { place, projectId, reload } = plugin;
    const { threadId } = place;
    const { key, appId, name, actions } = plugin.actions;
    const reasonText = (reason: ActionReason): string =>
      actionReasonText(
        tErrors,
        reason,
        pluginName(common.builtinNames, { key, name }),
      );
    const refusal = (reason: ActionReason): PluginCallError =>
      new PluginCallError(
        {
          kind: 'plugin_action',
          text: reasonText(reason),
          reason: reason.reason,
        },
        true,
      );

    /** The error of a press whose call did not succeed, as its button shows it. */
    const pressFailure = ({ result }: EndedPress): PluginCallError => {
      const { outcome, refusalReason, refusalDetail, text } = result.content;
      switch (outcome) {
        case 'interrupted':
          return new PluginCallError({ kind: 'stopped' }, true);
        case 'refused':
          return refusal({
            reason: refusalReason,
            program: missingProgram(refusalDetail),
          });
        case 'rejected':
          return new PluginCallError(
            {
              kind: 'plugin_action',
              text: t('notDone', { reason: tChat('outcome.rejected') }),
              reason: null,
            },
            true,
          );
        case 'unknown':
          return new PluginCallError(
            {
              kind: 'plugin_action',
              text: tChat('localAction.unknown'),
              reason: null,
            },
            false,
          );
        default:
          return new PluginCallError(
            {
              kind: 'error',
              reason: text === null ? { cause: 'other' } : { text },
            },
            false,
          );
      }
    };

    const press = async (
      action: string,
      args: Record<string, unknown>,
      onQueued: OnQueued,
    ): Promise<unknown> => {
      if (threadId === undefined)
        throw new Error('An action is pressed without a conversation');
      const ended = await pressPluginAction({
        live,
        threadId,
        body: { callId: crypto.randomUUID(), plugin: key, action, args },
        onQueued,
      });
      const { outcome } = ended.result.content;
      if (outcome === 'success' || outcome === 'empty')
        return ended.value ?? null;
      throw pressFailure(ended);
    };

    return {
      calls: async (name, args, claimedBy) => {
        // The control that started the call claims it before this task ends.
        await Promise.resolve();
        const onQueued = claimedBy();
        try {
          if (onQueued !== null) return await press(name, args, onQueued);
          const read = await appsApi.runFunction(
            appId,
            AppPathSegmentSchema.parse(name),
            { args, ...place },
          );
          return read.value;
        } catch (error) {
          if (!isApiRequestError(error)) throw error;
          if (error.code === AppsErrorCodeSchema.enum.PLUGIN_OFF)
            throw refusal({ reason: 'plugin_off', program: undefined });
          if (error.code === AppsErrorCodeSchema.enum.ACTION_UNAVAILABLE)
            throw refusal({
              reason:
                ToolRefusalReasonSchema.safeParse(error.reason).data ?? null,
              program: error.detail,
            });
          throw error;
        }
      },
      screen: {
        projectId,
        reload,
        unavailable: (action) => {
          const availability = actions.find(
            (item) => item.name === action,
          )?.availability;
          if (availability?.available === false)
            return reasonText({
              reason: availability.reason,
              program: availability.detail,
            });
          return threadId === undefined ? t('startChat') : null;
        },
      },
    };
  }, [plugin, live, common, t, tErrors, tChat]);
}
