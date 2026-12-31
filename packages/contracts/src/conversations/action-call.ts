import type { z } from 'zod';

/** Holds the flat arguments of a tool, as the model reads them, to `call`: the union of its calls by action. */
export function heldToCall(call: z.ZodType) {
  return (args: unknown, ctx: z.RefinementCtx): void => {
    for (const { path, message } of call.safeParse(args).error?.issues ?? []) {
      ctx.addIssue({ code: 'custom', path, message });
    }
  };
}
