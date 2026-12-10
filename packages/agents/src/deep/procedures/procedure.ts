import {
  type ProcedureDefinition,
  type ProcedureOperation,
  ScriptToolArgsSchema,
  TASK_TOOL,
  procedureToolName,
} from '@overture-os/contracts';
import { z } from 'zod';

import type { CallState } from '../../session/call-state';
import type { AnswerCall, ProcedureValue } from '../../session/history-entries';
import type { InCommitAgentTool } from '../../tools/tool';
import { scriptToolName } from '../../tools/script-tool-name';
import { envelope } from '../../model/provider-messages';

type Field = ProcedureDefinition['inputs'][number];
type Binding = ProcedureOperation['inputs'][number];
type JsonValue = z.infer<ReturnType<typeof z.json>>;
type Values = Record<string, JsonValue>;
type Completed = { operationId: string; callId: string };
type Evidence = { agentId: string; callId: string };

type Incomplete = {
  kind: 'incomplete';
  operationId: string | null;
  reason: string;
  completed: Completed[];
};

export type ProcedureDecision =
  | { kind: 'open'; operationId: string; call: Omit<AnswerCall, 'callId'> }
  | { kind: 'run'; call: CallState }
  | {
      kind: 'completed';
      values: Values;
      evidence: Evidence[];
      completed: Completed[];
    }
  | Incomplete;

function fieldSchema(field: Field) {
  switch (field.type) {
    case 'string':
      return z.string().refine((value) => value.trim().length > 0);
    case 'number':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'json':
      return z.json();
  }
}

/** The stored definition is the schema of the ordinary tool call. */
function inputSchema(procedure: ProcedureDefinition) {
  return z.strictObject({
    input: z
      .strictObject(
        Object.fromEntries(
          procedure.inputs.map((field) => [
            field.name,
            fieldSchema(field).describe(field.description),
          ]),
        ),
      )
      .refine((input) => ScriptToolArgsSchema.safeParse({ input }).success, {
        message: 'procedure input exceeds the saved script input limit',
      }),
  });
}

export function procedureTool(
  procedure: ProcedureDefinition,
): InCommitAgentTool<unknown> {
  return {
    name: procedureToolName(procedure.name),
    description: procedure.description,
    argsSchema: inputSchema(procedure),
    mode: 'in_commit',
    loggedArgs: () => ({}),
    async execute() {
      throw new Error('A procedure is executed by the deep agent tool step');
    },
  };
}

/** A checked JSON projection, not the log text or the provider's preview. */
export function projectOperation(
  operation: ProcedureOperation,
  raw: unknown,
): ProcedureValue {
  let value = raw;
  if (operation.kind === 'task' && typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return { kind: 'invalid', reason: 'task answer is not JSON' };
    }
  }
  const object = z.record(z.string(), z.json()).safeParse(value);
  if (!object.success)
    return { kind: 'invalid', reason: 'operation must return a JSON object' };

  const fields: [string, JsonValue][] = [];
  for (const field of operation.outputs) {
    const checked = fieldSchema(field).safeParse(
      Object.hasOwn(object.data, field.name)
        ? object.data[field.name]
        : undefined,
    );
    if (!checked.success || checked.data === undefined)
      return {
        kind: 'invalid',
        reason: `invalid or missing field: ${field.name}`,
      };
    fields.push([field.name, checked.data]);
  }
  const result = Object.fromEntries(fields);
  return ScriptToolArgsSchema.safeParse({ input: result }).success
    ? { kind: 'valid', fields: result }
    : {
        kind: 'invalid',
        reason: 'operation projection exceeds the JSON size limit',
      };
}

function bind(
  bindings: readonly Binding[],
  input: Values,
  previous: ReadonlyMap<string, Values>,
): Values | null {
  const values: [string, JsonValue][] = [];
  for (const { name, from } of bindings) {
    const source =
      from.kind === 'input' ? input : previous.get(from.operationId);
    if (source === undefined || !Object.hasOwn(source, from.field)) return null;
    const value = source[from.field];
    if (value === undefined) return null;
    values.push([name, value]);
  }
  const result = Object.fromEntries(values);
  return ScriptToolArgsSchema.safeParse({ input: result }).success
    ? result
    : null;
}

/** All execution progress comes from the immutable definition and committed records. */
export function nextProcedureAction(
  procedure: ProcedureDefinition,
  parent: Pick<CallState, 'callId' | 'args' | 'result'>,
  calls: readonly CallState[],
  agentId: string,
): ProcedureDecision {
  const completed: Completed[] = [];
  const fail = (operationId: string | null, reason: string): Incomplete => ({
    kind: 'incomplete',
    operationId,
    reason,
    completed,
  });
  if (parent.result !== null) return fail(null, 'procedure already closed');
  const args = inputSchema(procedure).safeParse(parent.args);
  if (!args.success) return fail(null, 'invalid procedure input');
  const input = z.record(z.string(), z.json()).parse(args.data.input);
  const own = calls.filter(
    (call) =>
      call.origin.kind === 'procedure' &&
      call.origin.procedureCallId === parent.callId,
  );
  const previous = new Map<string, Values>();
  const byOperation = new Map<string, CallState>();
  for (const call of own) {
    if (call.origin.kind !== 'procedure') continue;
    if (byOperation.has(call.origin.operationId))
      return fail(call.origin.operationId, 'duplicate operation in history');
    byOperation.set(call.origin.operationId, call);
  }

  for (const operation of procedure.operations) {
    const existing = byOperation.get(operation.id);
    if (existing !== undefined) {
      if (existing.result === null) return { kind: 'run', call: existing };
      const { result } = existing;
      if (result.outcome !== 'success' && result.outcome !== 'empty')
        return fail(operation.id, `operation ended as ${result.outcome}`);
      if (result.procedureValue?.kind !== 'valid')
        return fail(
          operation.id,
          result.procedureValue?.reason ??
            'checked operation result is missing',
        );
      previous.set(operation.id, result.procedureValue.fields);
      completed.push({ operationId: operation.id, callId: existing.callId });
      continue;
    }

    const values = bind(operation.inputs, input, previous);
    if (values === null)
      return fail(operation.id, 'operation input binding failed');
    if (operation.kind === 'script') {
      return {
        kind: 'open',
        operationId: operation.id,
        call: {
          tool: scriptToolName(operation.script),
          server: null,
          args: { input: values },
        },
      };
    }
    const description = [
      operation.instruction,
      envelope('procedure inputs', 'procedure', JSON.stringify(values)),
    ].join('\n\n');
    if (description.length > 8000)
      return fail(operation.id, 'subagent assignment exceeds the task limit');
    return {
      kind: 'open',
      operationId: operation.id,
      call: {
        tool: TASK_TOOL,
        server: null,
        args: {
          subagentType: operation.subagent,
          description,
          answerFields: operation.outputs.map(({ name, description }) => ({
            name,
            description,
          })),
        },
      },
    };
  }

  const values = bind(procedure.completion.outputs, input, previous);
  if (values === null) return fail(null, 'completion binding failed');
  const evidence: Evidence[] = [];
  for (const ref of procedure.completion.evidence) {
    const call = byOperation.get(ref.operationId);
    if (call === undefined)
      return fail(ref.operationId, 'evidence operation missing');
    if (ref.kind === 'operation_result') {
      evidence.push({ agentId, callId: call.callId });
      continue;
    }
    const source = previous.get(ref.operationId)?.[ref.callIdField];
    const childId = call.result?.childTaskId;
    if (
      typeof source !== 'string' ||
      source.trim() === '' ||
      childId === undefined ||
      !call.delegation?.taskIds.includes(childId)
    )
      return fail(ref.operationId, 'child evidence reference missing');
    evidence.push({ agentId: childId, callId: source });
  }
  return { kind: 'completed', values, evidence, completed };
}
