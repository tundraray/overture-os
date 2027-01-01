import { z } from 'zod';

import type { TypedField } from '@overture-os/contracts';

type JsonValue = z.infer<ReturnType<typeof z.json>>;
export type FieldValues = Record<string, JsonValue>;

function typeSchema(field: TypedField) {
  switch (field.type) {
    case 'string':
      return z.string();
    case 'number':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'json':
      return z.json();
  }
}

/** The one rule of a script's input and result, a procedure's input and operation result: a blank text is no value. */
function fieldSchema(field: TypedField) {
  const schema = typeSchema(field);
  return schema instanceof z.ZodString
    ? schema.refine((value) => value.trim().length > 0)
    : schema;
}

/** The schema of a call's arguments: every field, described, and no other key. */
const argsSchema = (
  fields: readonly TypedField[],
  valueSchema: (field: TypedField) => z.ZodType,
) =>
  z.strictObject(
    Object.fromEntries(
      fields.map((field) => [
        field.name,
        valueSchema(field).describe(field.description),
      ]),
    ),
  );

/** The arguments of a procedure's call. */
export const procedureArgsSchema = (fields: readonly TypedField[]) =>
  argsSchema(fields, fieldSchema);

/** The arguments of a plugin action's call; what an empty text means is the action's own matter. */
export const actionArgsSchema = (fields: readonly TypedField[]) =>
  argsSchema(fields, typeSchema);

/**
 * The value checked against the fields: every field is required and of its type, other keys pass. `values` holds only
 * the fields; `field` names the first that does not match, `null` when the value is not a JSON object.
 */
export type FieldsCheck =
  | { readonly ok: true; readonly values: FieldValues }
  | { readonly ok: false; readonly field: TypedField | null };

export function checkFields(
  fields: readonly TypedField[],
  value: unknown,
): FieldsCheck {
  const object = z.record(z.string(), z.json()).safeParse(value);
  if (!object.success) return { ok: false, field: null };

  const values: [string, JsonValue][] = [];

  for (const field of fields) {
    const checked = fieldSchema(field).safeParse(
      Object.hasOwn(object.data, field.name)
        ? object.data[field.name]
        : undefined,
    );

    if (!checked.success || checked.data === undefined) {
      return { ok: false, field };
    }

    values.push([field.name, checked.data]);
  }

  return { ok: true, values: Object.fromEntries(values) };
}
