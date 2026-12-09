import type {
  ProcedureCallView,
  ProcedureDefinition,
} from '@overture-os/contracts';

import type { CallState } from '../../session/call-state';

type OperationView = ProcedureCallView['operations'][number];

function wasStopped(call: CallState): boolean {
  return (
    call.result?.outcome === 'interrupted' ||
    call.result?.outcome === 'unknown'
  );
}

function reasonOf(call: CallState): string {
  const value = call.result?.procedureValue;
  if (value?.kind === 'invalid') return value.reason;
  const text = call.result?.text;
  if (text) {
    // A procedure's own error is its structured result. Other tool errors
    // are already text; large result wrappers still identify the stored call.
    if (text.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          'reason' in parsed &&
          typeof parsed.reason === 'string'
        )
          return parsed.reason.slice(0, 1000);
      } catch {
        // The text can be a truncated result, not a JSON value.
      }
    }
    return text.slice(0, 1000);
  }
  return call.result?.refusalReason ?? call.result?.outcome ?? 'Stopped';
}

/** The same folded calls the executor uses, without raw values or arguments. */
export function procedureView(
  definition: ProcedureDefinition,
  parent: CallState,
  calls: readonly CallState[],
  stopped: boolean,
): ProcedureCallView {
  const parentStopped =
    wasStopped(parent) || (parent.result === null && stopped);
  const closed = parent.result !== null || parentStopped;
  const own = new Map(
    calls.flatMap((call) =>
      call.origin.kind === 'procedure' &&
      call.origin.procedureCallId === parent.callId
        ? [[call.origin.operationId, call] as const]
        : [],
    ),
  );
  const operations = definition.operations.map((operation): OperationView => {
    const identity = {
      id: operation.id,
      kind: operation.kind,
      title: operation.id,
    };
    const call = own.get(operation.id);
    if (call === undefined)
      return { ...identity, status: closed ? 'not_run' : 'pending' };
    const childTaskId =
      call.result?.childTaskId ?? call.delegation?.taskIds[0];
    const started = {
      ...identity,
      callId: call.callId,
      ...(childTaskId === undefined ? {} : { childTaskId }),
    };
    if (call.result === null)
      return closed
        ? { ...started, status: 'stopped', reason: 'Procedure stopped' }
        : { ...started, status: 'running' };
    if (
      (call.result.outcome === 'success' || call.result.outcome === 'empty') &&
      call.result.procedureValue?.kind === 'valid'
    )
      return { ...started, status: 'completed' };
    return {
      ...started,
      status: wasStopped(call) ? 'stopped' : 'failed',
      reason: reasonOf(call),
    };
  });
  const base = {
    name: definition.name,
    description: definition.description,
    operations,
  };
  if (parentStopped)
    return { ...base, status: 'stopped', reason: reasonOf(parent) };
  if (parent.result === null)
    return { ...base, status: own.size === 0 ? 'pending' : 'running' };
  return parent.result.outcome === 'success'
    ? { ...base, status: 'completed' }
    : { ...base, status: 'incomplete', reason: reasonOf(parent) };
}
