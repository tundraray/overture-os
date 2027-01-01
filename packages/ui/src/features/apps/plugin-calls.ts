import { appsApi, pluginActionsApi } from '@overture-os/client';
import {
  AppPathSegmentSchema,
  type PluginActions,
  type PluginPlace,
} from '@overture-os/contracts';

/** A shipped plugin whose app a tab shows, and where the tab is open. */
export type OpenPlugin = {
  actions: PluginActions;
  /** The conversation or the new chat as the server is asked about it. */
  place: PluginPlace;
  /** The project of the conversation or of the new chat: `null` — outside projects, `undefined` — not known yet. */
  projectId: string | null | undefined;
};

/** Runs a call of a plugin's program: a call a control claims is a press of the action, any other reads for the screen. */
export type PluginCalls = (
  name: string,
  args: Record<string, unknown>,
  isClaimed: () => boolean,
) => Promise<unknown>;

export function pluginCalls({ actions, place }: OpenPlugin): PluginCalls {
  const { key, appId } = actions;

  return async (name, args, isClaimed) => {
    // The control that started the call claims it before this task ends.
    await Promise.resolve();

    if (!isClaimed()) {
      const read = await appsApi.runFunction(
        appId,
        AppPathSegmentSchema.parse(name),
        { args, ...place },
      );

      return read.value;
    }
    if (place.threadId === undefined) {
      throw new Error('An action is pressed without a conversation');
    }

    const pressed = await pluginActionsApi.press(place.threadId, {
      plugin: key,
      action: name,
      args,
    });

    return pressed.value;
  };
}
