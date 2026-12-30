import {
  type PluginAction,
  pluginServer,
  type ToolPair,
  type ToolRefusalReason,
  ToolRefusalReasonSchema,
} from '@overture-os/contracts';

import {
  planRefusal,
  READ_ONLY_REFUSAL,
  type RepeatDecision,
  repeatRefusalText,
} from '../agent/rules/call-rule';
import type { RecordHeader } from '../start/record-library';
import { parseArgs } from '../tools/call-check';
import { pluginActionPair } from '../tools/plugin-action';
import type { ToolRunResult } from '../tools/tool';
import {
  type ActionTool,
  isAction,
  type SessionTool,
} from '../tools/tool-registry';

const {
  plugin_off: pluginOff,
  no_access: noAccess,
  repeated_call: repeatedCall,
} = ToolRefusalReasonSchema.enum;

export interface ActionRefusal {
  readonly kind: 'refuse';
  readonly reason: ToolRefusalReason;
  readonly text: string;
}

/** The end of a call that was refused before its action started. */
export function refusedRun({
  reason,
  text,
}: ActionRefusal): Extract<ToolRunResult, { kind: 'refused' }> {
  return { kind: 'refused', reason, text };
}

/** The refusal of an action whose plugin the user turned off, or that is no longer shipped. */
export const PLUGIN_OFF_REFUSAL: ActionRefusal = {
  kind: 'refuse',
  reason: pluginOff,
  text: 'The action did not run: its plugin is turned off. Go on without it, or tell the user that the task needs the plugin turned on.',
};

const PROJECT_CLOSED_REFUSAL: ActionRefusal = {
  kind: 'refuse',
  reason: noAccess,
  text: 'The action did not run: the user has no access to the project of this conversation. Go on without it, or tell the user that the project is closed to them.',
};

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
  /** The user sees the project of the conversation. */
  readonly projectOpen: boolean;
  readonly args: unknown;
  /**
   * Who calls. The model's call has rules of its own: how often it made the same one, and whether its steps wait for
   * approval. A CLI plans and repeats by its own rules. `readOnlyRun` — a schedule that may only read started the turn;
   * it does not bind the user, who presses a button himself.
   */
  readonly source:
    | {
        readonly kind: 'model';
        readonly readOnlyRun: boolean;
        readonly repeat: RepeatDecision;
        readonly planMode: boolean;
      }
    | { readonly kind: 'cli'; readonly readOnlyRun: boolean }
    | { readonly kind: 'button' };
}

export type ActionVerdict =
  | { readonly kind: 'run'; readonly tool: ActionTool; readonly args: unknown }
  | ActionRefusal;

/** Why the model's call does not run now; `null` — its rules let it. */
function modelRefusal(
  { changes }: PluginAction,
  source: Extract<ActionCheckFacts['source'], { kind: 'model' }>,
): ActionRefusal | null {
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
  return planRefused && { kind: 'refuse', ...planRefused };
}

/** The one check of a plugin's action, whoever calls it: run it or refuse with a reason. */
export function checkAction({
  tool,
  projectOpen,
  args,
  source,
}: ActionCheckFacts): ActionVerdict {
  if (tool === null) return PLUGIN_OFF_REFUSAL;
  if (!projectOpen) return PROJECT_CLOSED_REFUSAL;
  const parsed = parseArgs(tool.inputSchema, args);
  if (parsed.kind === 'refused')
    return { kind: 'refuse', reason: parsed.reason, text: parsed.text };
  const { declared } = tool.action;
  const refusal =
    source.kind === 'model' ? modelRefusal(declared, source) : null;
  if (refusal !== null) return refusal;
  if (source.kind !== 'button' && source.readOnlyRun && declared.changes)
    return READ_ONLY_REFUSAL;
  return { kind: 'run', tool, args: parsed.args };
}
