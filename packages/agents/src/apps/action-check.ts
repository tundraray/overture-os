import {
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
import { grantedCommand, pluginActionPair } from '../tools/plugin-action';
import {
  type ActionTool,
  isAction,
  type SessionTool,
} from '../tools/tool-registry';

const {
  plugin_off: pluginOff,
  no_access: noAccess,
  desktop_required: desktopRequired,
  other_desktop: otherDesktop,
  repeated_call: repeatedCall,
} = ToolRefusalReasonSchema.enum;

/** Why an action does not run now, and what the model reads. */
const UNAVAILABLE_TEXTS = {
  [pluginOff]:
    'The plugin of this action is turned off, so the action did not run. ' +
    'Go on without it, or tell the user that the task needs the plugin turned on.',
  [noAccess]:
    'The user has no access to the project of this conversation, so the action did not run. Go on without it.',
  [desktopRequired]:
    "This action runs on the user's computer and needs the desktop app, so it did not run. " +
    'Go on without it, or tell the user that the task needs the desktop app.',
  [otherDesktop]:
    'The user works in this conversation on another computer, so the action did not run. ' +
    'Go on without it, or tell the user that the task needs that computer.',
} as const;

type UnavailableReason = keyof typeof UNAVAILABLE_TEXTS;

export interface ActionRefusal {
  readonly kind: 'refuse';
  readonly reason: ToolRefusalReason;
  readonly text: string;
}

export function unavailable(reason: UnavailableReason): ActionRefusal {
  return { kind: 'refuse', reason, text: UNAVAILABLE_TEXTS[reason] };
}

/** The refusal of an action whose plugin the user turned off, or that is no longer shipped. */
export const PLUGIN_OFF_REFUSAL = unavailable(pluginOff);

type Availability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: UnavailableReason };

/** Whether an action of an enabled plugin runs now in the conversation; `projectOpen` — the user sees its project. */
export function actionAvailability(
  action: Pick<PluginAction, 'executor'>,
  projectOpen: boolean,
): Availability {
  if (!projectOpen) return { available: false, reason: noAccess };
  return action.executor === 'local'
    ? { available: false, reason: desktopRequired }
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
  readonly args: unknown;
  /**
   * Who calls. The model's call has rules of its own: how often it made the same one, and whether its steps wait for
   * approval. A button is pressed by the user, who answers the card himself even in a schedule's run.
   */
  readonly source:
    | {
        readonly kind: 'model';
        readonly repeat: RepeatDecision;
        readonly planMode: boolean;
      }
    | { readonly kind: 'button' };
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
  const { tool, projectOpen, source, consent } = facts;
  if (tool === null) return PLUGIN_OFF_REFUSAL;
  const { declared } = tool.action;
  const availability = actionAvailability(declared, projectOpen);
  if (!availability.available) return unavailable(availability.reason);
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
