import type {
  CliClosedReason,
  ToolRefusalReason,
} from '@overture-os/contracts';

/** Why a CLI takes no message now. */
export type CliRefusal = CliClosedReason | 'desktop_offline';

/** Why an agent cannot set a CLI to work for this conversation now. */
export type CliStartRefusal = Extract<
  ToolRefusalReason,
  'desktop_required' | 'desktop_offline' | 'folder_not_chosen'
>;

/** Why a CLI is not set to work, and what the user is to be told: the model reads both. */
export const CLI_REFUSAL_TEXT: Readonly<
  Record<
    CliRefusal | CliStartRefusal,
    { readonly why: string; readonly tell: string }
  >
> = {
  plugin_off: {
    why: 'its plugin is turned off',
    tell: 'to turn the plugin on',
  },
  desktop_required: {
    why: "it runs on the user's computer, and the user did not write from the desktop app",
    tell: 'to write from the desktop app',
  },
  other_desktop: {
    why: 'it works on another computer of the user',
    tell: 'to write from that computer',
  },
  desktop_offline: {
    why: "there is no connection with the user's computer",
    tell: 'to open the desktop app on that computer',
  },
  folder_not_chosen: {
    why: 'this conversation is in no project, so there is no folder to work in',
    tell: 'to start the conversation in a project with a folder chosen on this computer',
  },
};

/** Who may write to a CLI; the upper part provides it as `CLI_ACCESS`. */
export interface CliAccess {
  /**
   * Why the conversation's CLI takes no message written on this computer now (`null` — the web or a task at its time);
   * `null` — it takes it. A conversation with a model takes any.
   */
  refusal(
    conversationId: string,
    installationId: string | null,
  ): Promise<CliRefusal | null>;
  /**
   * Why no CLI starts inside the conversation `rootId` on this computer (`null` — none); `null` — it does. It works in
   * the folder of the conversation's project.
   */
  startRefusal(
    rootId: string,
    installationId: string | null,
  ): Promise<CliStartRefusal | null>;
}
