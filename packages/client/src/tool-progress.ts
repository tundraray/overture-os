import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  READ_FILE_TOOL,
  SAVE_FILE_TOOL,
  type AnswerToolCall,
  type BackgroundScript,
  type Confirmation,
  type HistoryEntry,
} from '@overture-os/contracts';

import type { DraftCall } from './draft';

/** A saved file belongs immediately after its call in the answer. */
export const savesFile = (call: AnswerToolCall): boolean =>
  call.server === null && call.tool === SAVE_FILE_TOOL;

export type ToolResult = Extract<
  HistoryEntry,
  { kind: 'tool_result' }
>['content'] & {
  /** The call's script still runs in the background (`withScript`). */
  background?: true;
};

function withScript(result: ToolResult, script: BackgroundScript): ToolResult {
  if (script.state === 'running') {
    return { ...result, text: null, output: null, background: true };
  }

  const { outcome, text, output, interruption } = script;
  return { ...result, outcome, text, output, interruption };
}

export function decisionsByCallOf(
  decisions: readonly Confirmation[],
  ownerId: string,
): Map<string, Confirmation> {
  const byCall = new Map<string, Confirmation>();

  for (const decision of decisions) {
    if (
      decision.agentId === ownerId &&
      byCall.get(decision.callId)?.status !== 'open'
    ) {
      byCall.set(decision.callId, decision);
    }
  }

  return byCall;
}

function approvalOf(decision: Confirmation) {
  const id = decision.decisionId;
  if (decision.status === 'open') return { id };
  if (decision.status === 'cancelled') {
    return { id, resolution: 'cancelled' as const };
  }

  return { id, approved: decision.resolution?.approve === true };
}

export function toolResultsOf(
  entries: readonly HistoryEntry[],
  scripts: readonly BackgroundScript[],
) {
  const results = new Map<string, ToolResult>();

  for (const entry of entries) {
    if (entry.kind === 'tool_result') {
      results.set(entry.content.callId, entry.content);
    }
  }

  for (const script of scripts) {
    const result = results.get(script.callId);
    if (result !== undefined) {
      results.set(script.callId, withScript(result, script));
    }
  }

  return results;
}

/** What the user answered to the card of a CLI's permission; `reply` — until the reply ends. */
export type PermissionDecision = 'once' | 'reply' | 'rejected';

/** The state of a call without a result. */
function unansweredState(state: AnswerToolCall['state']) {
  // The answer entry may mark a call done before the feed has read its result: until then the call still runs.
  return state === 'done' ? 'sending' : state;
}

function permissionDecisionOf(
  decision: Confirmation | undefined,
): PermissionDecision | undefined {
  const resolution = decision?.resolution ?? null;
  if (resolution === null) return undefined;
  if (!resolution.approve) return 'rejected';

  return resolution.forSession === true ? 'reply' : 'once';
}

export function toolProgress(
  call: AnswerToolCall,
  result: ToolResult | undefined,
  decision: Confirmation | undefined,
  fileNames: ReadonlyMap<string, string>,
) {
  const outcome = result?.outcome ?? null;

  // An approved edit carries the arguments the call actually ran with.
  const approvedAnswer =
    decision?.resolution?.approve === true ? decision.resolution : null;

  const ranArgs = approvedAnswer === null ? call.args : approvedAnswer.args;
  const file = result?.file ?? null;

  const artifact = {
    state: result === undefined ? unansweredState(call.state) : 'done',
    outcome,
    server: call.server,
    fileName: fileNameOf(call, fileNames),
    toolTitle: call.toolTitle,
    argLabels: call.argLabels,
    scriptCode: call.scriptCode,
    action: call.action,
    ...(decision?.kind === AGENTS_CLI_PERMISSION_CONFIRMATION && {
      decision: permissionDecisionOf(decision),
    }),
    ...(call.procedure === undefined ? {} : { procedure: call.procedure }),
    refusalReason: result?.refusalReason ?? null,
    refusalDetail: result?.refusalDetail ?? null,
    output: result?.output ?? null,
    recorded: result?.recorded,
    background: result?.background,
    interruption: result?.interruption,
    cut: result?.cut,
    exitCode: result?.exitCode,
    ...(file === null || savesFile(call) ? {} : { file }),
    ...(result?.app === undefined ? {} : { app: result.app }),
    startedAt: result?.startedAt ?? null,
    finishedAt: result?.finishedAt ?? null,
  } as const;

  return {
    callId: call.callId,
    toolName: call.tool,
    args: ranArgs,
    argsText: JSON.stringify(ranArgs ?? null),
    result: result?.text ?? undefined,
    artifact,
    approval: decision === undefined ? undefined : approvalOf(decision),
  };
}

export function draftToolProgress({ callId, tool, args }: DraftCall) {
  return {
    callId,
    toolName: tool,
    args: undefined,
    argsText: args,
    result: undefined,
    artifact: {
      state: 'requested',
      outcome: null,
      server: null,
      refusalReason: null,
      output: null,
      startedAt: null,
      finishedAt: null,
    } as const,
    approval: undefined,
  };
}

/** A string field of an unknown value. */
export function stringField(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;

  const field: unknown = Reflect.get(value, key);
  return typeof field === 'string' && field !== '' ? field : undefined;
}

/** The file a file tool's call names: `save_file` writes `name`, `read_file` reads `fileId`; null for other calls. */
function fileNameOf(
  call: AnswerToolCall,
  fileNames: ReadonlyMap<string, string>,
): string | null {
  if (savesFile(call)) return stringField(call.args, 'name') ?? null;
  if (call.server !== null || call.tool !== READ_FILE_TOOL) return null;

  const fileId = stringField(call.args, 'fileId');
  return fileId === undefined ? null : (fileNames.get(fileId) ?? null);
}

function filesOf(entry: HistoryEntry) {
  if (entry.kind === 'task' || entry.kind === 'user_message') {
    return entry.content.files;
  }

  return entry.kind === 'tool_result' && entry.content.file !== null
    ? [entry.content.file]
    : [];
}

/** The names of the files the entries carry, by id: message and task files and the files agents saved. */
export function fileNamesOf(
  entries: readonly HistoryEntry[],
): Map<string, string> {
  const names = new Map<string, string>();

  for (const entry of entries) {
    for (const file of filesOf(entry)) names.set(file.id, file.name);
  }

  return names;
}
