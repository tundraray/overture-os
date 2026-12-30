import type {
  CallToolResult,
  ElicitRequestFormParams,
  ElicitResult,
} from '@modelcontextprotocol/server';
import { z } from 'zod';

import type { LogDataset } from '../dataset';

/**
 * Outcome of one tool call: a JSON result, the content blocks the server answers with as they are, or a rejection
 * the server turns into an `isError` result.
 */
export type ToolCallOutcome =
  | { ok: true; result: Record<string, unknown> }
  | { ok: true; content: CallToolResult['content'] }
  | { ok: false; error: string };

/** A fixture tool as the server lists and calls it. */
export interface FixtureTool {
  name: string;
  /** The tool's name for the user, listed as the MCP `title`. */
  title: string;
  description: string;
  /** Listed with `readOnlyHint: true` when set; a tool without the hint changes something (KD-4). */
  readOnly: boolean;
  /** JSON Schema of the arguments, generated from the zod schema; a property's `title` is its label for the user. */
  inputSchema: { type: 'object'; [keyword: string]: unknown };
  /** JSON Schema of the result, generated from the tool's result schema; absent for a tool that declares no shape. */
  outputSchema?: { type: 'object'; [keyword: string]: unknown };
  call(args: unknown, dataset: LogDataset): ToolCallOutcome;
  /**
   * The tool asks the user for data before it answers (MCP elicitation): the server sends `request` during the call
   * and answers with `result` of the user's answer. A client that does not declare elicitation gets a tool error.
   */
  elicitation?: {
    request: ElicitRequestFormParams;
    result(answer: ElicitResult): Record<string, unknown>;
  };
  /**
   * Listed as the tool's `_meta.ui` (MCP Apps): the `ui://` widget the host shows after the call, and who sees the
   * tool — a tool without `model` is called only by its server's widget.
   */
  ui?: {
    resourceUri?: string;
    visibility?: readonly ('model' | 'app')[];
  };
}

interface ToolDefinition<Schema extends z.ZodType> {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  argsSchema: Schema;
  /** Strict schema of what `run` returns: listed as the tool's `outputSchema` and checked on every result (KD-6). */
  resultSchema?: z.ZodObject;
  /** Returns an error string for a rejection that depends on the data (an invalid cursor). */
  run(
    args: z.output<Schema>,
    dataset: LogDataset,
  ): Record<string, unknown> | string;
}

/**
 * Binds a zod argument schema to its handler; arguments outside the schema are rejected before the handler runs.
 * A result outside `resultSchema` is a fixture defect, so the call throws instead of answering.
 */
export function defineTool<Schema extends z.ZodObject>(
  definition: ToolDefinition<Schema>,
): FixtureTool {
  const { resultSchema } = definition;
  return {
    name: definition.name,
    title: definition.title,
    description: definition.description,
    readOnly: definition.readOnly,
    // `argsSchema` and `resultSchema` are zod objects, so each JSON Schema root is an object.
    inputSchema: {
      ...z.toJSONSchema(definition.argsSchema, { io: 'input' }),
      type: 'object',
    },
    ...(resultSchema === undefined
      ? {}
      : {
          outputSchema: {
            ...z.toJSONSchema(resultSchema, { io: 'output' }),
            type: 'object' as const,
          },
        }),
    call(args, dataset) {
      const parsed = parseArgs(definition, args);
      if (!parsed.ok) return parsed;
      const result = definition.run(parsed.args, dataset);
      if (typeof result === 'string') {
        return { ok: false, error: result };
      }
      const checked = resultSchema?.safeParse(result);
      if (checked !== undefined && !checked.success) {
        throw new Error(
          `${definition.name} returned a result outside its result schema: ${z.prettifyError(checked.error)}`,
        );
      }
      return { ok: true, result };
    },
  };
}

/** The arguments of a call parsed by the tool's schema, or the rejection that names what is wrong. */
export function parseArgs<Schema extends z.ZodType>(
  tool: { readonly name: string; readonly argsSchema: Schema },
  args: unknown,
):
  | { readonly ok: true; readonly args: z.output<Schema> }
  | { readonly ok: false; readonly error: string } {
  const parsed = tool.argsSchema.safeParse(args ?? {});
  return parsed.success
    ? { ok: true, args: parsed.data }
    : {
        ok: false,
        error: `invalid arguments for ${tool.name}: ${z.prettifyError(parsed.error)}`,
      };
}
