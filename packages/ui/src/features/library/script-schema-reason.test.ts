import { describe, expect, it } from 'vitest';

import { ScriptSchema } from '@overture-os/contracts';

import { testTranslator } from '../../test-support';

import { scriptSchemaReason } from './script-schema-reason';

const t = testTranslator('library');

/** The result schema's reason the form shows for a typed value. */
function reasonFor(outputFields: unknown): string {
  const parsed = ScriptSchema.safeParse({
    name: 'count_rows',
    description: 'Counts rows',
    code: 'return 1;',
    class: 'read',
    owner: null,
    outputFields,
  });

  const issues = (parsed.error?.issues ?? []).filter(
    (issue) => issue.path[0] === 'outputFields',
  );

  return scriptSchemaReason(t, issues, outputFields);
}

describe('scriptSchemaReason', () => {
  // A wrong schema names every wrong field and says what is wrong in plain words, not the validator's message.
  it.each([
    [
      [{ name: 'count', type: 'integer' }],
      'field 1 “count”: no description; field 1 “count”: unknown type “integer” — use string, number, boolean or json',
    ],
    [
      [
        { name: 'a', description: 'A', type: 'string' },
        { name: 'a', description: 'B', type: 'number' },
      ],
      'field 2 “a”: the name repeats an earlier field',
    ],
    [
      [{ description: 'A', type: 'json' }, 'x'],
      'field 1: no name; field 2: not an object with a name, a description and a type',
    ],
    [{ name: 'a' }, 'not a list of fields — write [ ] with the fields inside'],
    [[], 'add at least one field or leave the schema empty'],
  ])('%j', (value, reason) => {
    expect(reasonFor(value)).toBe(reason);
  });
});
