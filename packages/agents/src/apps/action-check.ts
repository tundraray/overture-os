import {
  type ActionAvailability,
  AGENTS_TOOL_CONFIRMATION,
  type PluginAction,
  pluginServer,
  type ToolPair,
  type ToolRefusalReason,
  ToolRefusalReasonSchema,
} from '@overture-os/contracts';

import {
  callRule,
  type CallRuleFacts,
  planRefusal,
  type RepeatDecision,
  repeatRefusalText,
} from '../agent/rules/call-rule';
import type { ToolGrant } from '../session/history-entries';
import type { RecordHeader } from '../start/record-library';
import { parseArgs } from '../tools/call-check';
import type { ToolRunResult } from '../tools/tool';
import { grantedCommand, pluginActionPair } from '../tools/plugin-action';
import {
  type ActionTool,
  isAction,
  type SessionTool,
} from '../tools/tool-registry';
import type { CallAddress } from './call-address';
import type { LocalAvailability } from './local-actions';

const {
  plugin_off: pluginOff,
  no_access: noAccess,
  desktop_required: desktopRequired,
  other_desktop: otherDesktop,
  desktop_offline: desktopOffline,
  desktop_outdated: desktopOutdated,
  folder_not_chosen: folderNotChosen,
  folder_unavailable: folderUnavailable,
  program_missing: programMissing,
  repeated_call: repeatedCall,
} = ToolRefusalReasonSchema.enum;

/** Why an action does not run now, and what the user is to be told when the task needs it: the model reads both. */
const UNAVAILABLE_TEXTS = {
  [pluginOff]: {
    why: 'its plugin is turned off',
    tell: 'that the task needs the plugin turned on',
  },
  [noAccess]: {
    why: 'the user has no access to the project of this conversation',
    tell: 'that the project is closed to them',
  },
  [desktopRequired]: {
    why: "it runs on the user's computer, and the user did not write from the desktop app",
    tell: 'to write from the desktop app',
  },
  [otherDesktop]: {
    why: 'the user works in this conversation on another computer',
    tell: 'that the task needs that computer',
  },
  [desktopOffline]: {
    why: "there is no connection with the user's computer",
    tell: 'to open the desktop app on that computer',
  },
  [desktopOutdated]: {
    why: "the desktop app on the user's computer is too old",
    tell: 'to update the app',
  },
  [folderNotChosen]: {
    why: 'no project folder is chosen for this conversation',
    tell: 'that the task needs a project with a folder chosen on this computer',
  },
  [folderUnavailable]: {
    why: "the project folder does not open on the user's computer",
    tell: 'to check the folder or to choose another',
  },
  [programMissing]: {
    why: "a needed program is missing on the user's computer",
    tell: 'to install the program',
  },
} as const;

type UnavailableReason = keyof typeof UNAVAILABLE_TEXTS;

export interface ActionRefusal {
  readonly kind: 'refuse';
  readonly reason: ToolRefusalReason;
  readonly text: string;
  /** The missing program of `program_missing`. */
  readonly refusalDetail?: { readonly program: string };
}

/** The texts of the reason; `program` — the missing one of `program_missing`. */
export function unavailableTexts(
  reason: UnavailableReason,
  program?: string,
): { readonly why: string; readonly tell: string } {
  const { why, tell } = UNAVAILABLE_TEXTS[reason];
  return { why: program === undefined ? why : `${why} (${program})`, tell };
}

export function unavailable(
  reason: UnavailableReason,
  program?: string,
): ActionRefusal {
  const { why, tell } = unavailableTexts(reason, program);
  return {
    kind: 'refuse',
    reason,
    text: `The action did not run: ${why}. Go on without it, or tell the user ${tell}.`,
    ...(program === undefined ? {} : { refusalDetail: { program } }),
  };
}

/** The end of a call that was refused before its action started. */
export function refusedRun({
  reason,
  text,
  refusalDetail,
}: ActionRefusal): Extract<ToolRunResult, { kind: 'refused' }> {
  return { kind: 'refused', reason, text, refusalDetail };
}

/** The refusal of an action whose plugin the user turned off, or that is no longer shipped. */
export const PLUGIN_OFF_REFUSAL = unavailable(pluginOff);

type Availability = ActionAvailability &
  (
    | { readonly available: true }
    | { readonly available: false; readonly reason: UnavailableReason }
  );

/** What the availability of the local actions is decided on, read right before it and never kept. */
export interface ComputerFacts {
  /** The computer the actions would go to. */
  readonly address: CallAddress;
  /**
   * The project whose folder the actions work in, `null` — there is none; `undefined` — the project decides nothing:
   * the question names no conversation and no project, or the folder of a CLI's conversation, so the answer stands.
   */
  readonly projectId: string | null | undefined;
  /** What the computer said of each action by its name; empty when there is no computer to ask. */
  readonly answers: ReadonlyMap<string, LocalAvailability>;
}

/** No computer to run on: what a call without an address gets, and a step without local actions. */
export const NO_COMPUTER: ComputerFacts = {
  address: { kind: 'none', reason: desktopRequired },
  projectId: null,
  answers: new Map(),
};

/** The first reason a local action does not run now: the address, the connection and the app, the project's folder. */
function localAvailability(
  name: string,
  { address, projectId, answers }: ComputerFacts,
): Availability {
  if (address.kind === 'none')
    return { available: false, reason: address.reason };
  const answer = answers.get(name);
  if (answer === undefined)
    throw new Error(`The computer was not asked about action ${name}`);
  const works =
    answer.available ||
    (answer.reason !== desktopOffline && answer.reason !== desktopOutdated);
  return works && projectId === null
    ? { available: false, reason: folderNotChosen }
    : answer;
}

/** Whether an action of an enabled plugin runs now; `projectOpen` — the user sees the project of the conversation. */
export function actionAvailability(
  action: Pick<PluginAction, 'executor' | 'name'>,
  {
    projectOpen,
    computer,
  }: { readonly projectOpen: boolean; readonly computer: ComputerFacts },
): Availability {
  if (!projectOpen) return { available: false, reason: noAccess };
  return action.executor === 'local'
    ? localAvailability(action.name, computer)
    : { available: true };
}

/** The plugin's action a call names. */
export interface NamedAction {
  readonly pair: ToolPair;
  /** `null` — its plugin is off for the user or no longer shipped. */
  readonly tool: ActionTool | null;
}

/**
 * The action the called name spells, by the step's tools and the owner's list; `undefined` — it spells none, and a name
 * an enabled plugin does not declare is an unknown tool as any other.
 */
export function namedAction(
  name: string,
  tools: readonly SessionTool[],
  listed: readonly Pick<RecordHeader, 'pluginActions'>[],
): NamedAction | undefined {
  const pair = pluginActionPair(name);
  if (pair === null) return undefined;
  const tool = tools.filter(isAction).find((action) => action.name === name);
  if (tool !== undefined) return { pair, tool };
  const enabled = listed.some(
    ({ pluginActions }) =>
      pluginActions !== undefined &&
      pluginServer(pluginActions.key) === pair.server,
  );
  return enabled ? undefined : { pair, tool: null };
}

/** What a call of an action is decided on, read by its caller before it. */
export interface ActionCheckFacts {
  readonly tool: NamedAction['tool'];
  readonly projectOpen: boolean;
  /** The computer of the call; read only for a local action. */
  readonly computer: ComputerFacts;
  readonly args: unknown;
  /**
   * Who calls. The model's call has rules of its own: how often it made the same one, and whether its steps wait for
   * approval. A button is pressed by the user, who answers the card himself even in a schedule's run. A CLI plans and
   * repeats by its own rules.
   */
  readonly source:
    | {
        readonly kind: 'model';
        readonly repeat: RepeatDecision;
        readonly planMode: boolean;
      }
    | { readonly kind: 'button' | 'cli' };
  /** The user approved this call on its card, or what may stand for his decision. */
  readonly consent: 'approved' | Omit<CallRuleFacts, 'cardKind'>;
}

export type ActionVerdict =
  | {
      readonly kind: 'run';
      readonly tool: ActionTool;
      readonly args: unknown;
      /** The permission a changing action goes by without a card. */
      readonly grant?: ToolGrant;
    }
  | { readonly kind: 'ask'; readonly tool: ActionTool; readonly args: unknown }
  | ActionRefusal;

/**
 * The one check of a plugin's action, whoever calls it: run it, ask the user or refuse with a reason. A turned off
 * plugin goes first, since nothing else matters then; the rest of the availability, the arguments, the rules of the
 * model's calls and the consent of a changing action follow.
 */
export function checkAction(facts: ActionCheckFacts): ActionVerdict {
  const { tool, source, consent } = facts;
  if (tool === null) return PLUGIN_OFF_REFUSAL;
  const { declared } = tool.action;
  const availability = actionAvailability(declared, facts);
  if (!availability.available)
    return unavailable(availability.reason, availability.detail);
  const parsed = parseArgs(tool.inputSchema, facts.args);
  if (parsed.kind === 'refused')
    return { kind: 'refuse', reason: parsed.reason, text: parsed.text };
  const { changes } = declared;
  if (source.kind === 'model') {
    if (source.repeat.kind === 'refuse')
      return {
        kind: 'refuse',
        reason: repeatedCall,
        text: repeatRefusalText(source.repeat.callIds),
      };
    const planRefused = planRefusal({
      planMode: source.planMode,
      readOnly: !changes,
      needsCard: changes,
      cardByArgs: false,
      proposesSteps: false,
    });
    if (planRefused !== null) return { kind: 'refuse', ...planRefused };
  }
  const run = { kind: 'run', tool, args: parsed.args } as const;
  if (!changes || consent === 'approved') return run;
  const ruling = callRule({
    ...consent,
    pair: consent.pair && {
      ...consent.pair,
      command: grantedCommand(declared, parsed.args),
    },
    scheduleId: source.kind === 'button' ? null : consent.scheduleId,
    cardKind: AGENTS_TOOL_CONFIRMATION,
  });
  switch (ruling.kind) {
    case 'send':
      return { ...run, grant: ruling.grant };
    case 'card':
      return { ...run, kind: 'ask' };
    case 'refuse':
      return ruling;
  }
}
