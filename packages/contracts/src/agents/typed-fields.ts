import { z } from 'zod';

import { ScriptNameSchema } from './agents';

/** One-line texts and lists of typed fields: what the library's records and a plugin's actions declare alike. */

/**
 * A name stays on one line: no line break or other control character, so a name can never add a line
 * of its own to a tool description.
 */
// oxlint-disable-next-line no-control-regex -- the C0 and C1 controls (Unicode Cc) as a range: model providers reject \P{Cc} in a tool schema's pattern
export const ONE_LINE = /^[^\u0000-\u001F\u007F-\u009F]*$/;

/**
 * `pattern` replaces the one-line rule with a stricter one rather than adding a second `.regex()`: zod emits two
 * patterns as an `allOf`, which the tool schema sent to the model turns into an empty object.
 */
function lineSchema(maxLength: number, pattern = ONE_LINE) {
  return z
    .string()
    .trim()
    .max(maxLength)
    .regex(pattern, { message: 'forbidden characters' });
}

export function nameSchema(maxLength: number, pattern = ONE_LINE) {
  return lineSchema(maxLength, pattern).min(1);
}

/** The names repeat without case: the index of the first repeat, -1 without any. */
export function firstRepeat(names: readonly string[]): number {
  const seen = new Set<string>();
  return names.findIndex((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return true;

    seen.add(key);
    return false;
  });
}

/** A typed field: a script's input or result field, a procedure's input, an operation's result field or an action's input. */
export const TypedFieldSchema = z.object({
  name: ScriptNameSchema,
  description: nameSchema(1000),
  type: z.enum(['string', 'number', 'boolean', 'json']),
});
export type TypedField = z.infer<typeof TypedFieldSchema>;

/** A list of fields, at most 10, names not repeated. */
export function typedFieldsSchema(min: number) {
  return z
    .array(TypedFieldSchema)
    .min(min)
    .max(10)
    .superRefine((fields, ctx) => {
      const repeated = firstRepeat(fields.map(({ name }) => name));
      if (repeated !== -1) {
        ctx.addIssue({
          code: 'custom',
          path: [repeated, 'name'],
          message: 'field names repeat',
        });
      }
    });
}
