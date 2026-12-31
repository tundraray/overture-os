import type { z } from 'zod';

import type { LibraryTranslator } from '@overture-os/ui';

type FieldPart = 'name' | 'description' | 'type';

/** What is wrong with one part of a field: missing, or present and invalid. */
const PART_REASON = {
  name: { missing: 'noName', invalid: 'badName' },
  description: { missing: 'noDescription', invalid: 'badDescription' },
  type: { missing: 'noType', invalid: 'badType' },
} as const;

const isPart = (key: PropertyKey | undefined): key is FieldPart =>
  key === 'name' || key === 'description' || key === 'type';

/** The field at a position of the schema's list, as the author typed it. */
function fieldAt(value: unknown, index: number): Record<string, unknown> {
  const field: unknown = Array.isArray(value) ? value[index] : undefined;
  return typeof field === 'object' && field !== null
    ? Object.fromEntries(Object.entries(field))
    : {};
}

/** What is wrong with one part of a field, in plain words. */
function partReason(
  t: LibraryTranslator,
  code: z.core.$ZodIssue['code'],
  field: Record<string, unknown>,
  part: FieldPart,
): string {
  if (code === 'custom') return t('scripts.errors.schema.nameRepeats');

  if (field[part] === undefined) {
    return t(`scripts.errors.schema.${PART_REASON[part].missing}`);
  }

  return part === 'type'
    ? t('scripts.errors.schema.badType', { type: String(field.type) })
    : t(`scripts.errors.schema.${PART_REASON[part].invalid}`);
}

/** One issue of a schema field in plain words: which field, then what is wrong with it. */
function issueReason(
  t: LibraryTranslator,
  issue: z.core.$ZodIssue,
  value: unknown,
): string {
  const [, index, part] = issue.path;
  if (typeof index !== 'number') {
    if (issue.code === 'too_small') return t('scripts.errors.schema.tooFew');
    if (issue.code === 'too_big') return t('scripts.errors.schema.tooMany');

    return t('scripts.errors.schema.notList');
  }

  const field = fieldAt(value, index);
  const position = index + 1;

  const where =
    typeof field.name === 'string' && field.name !== ''
      ? t('scripts.errors.schema.fieldNamed', { position, name: field.name })
      : t('scripts.errors.schema.field', { position });

  if (!isPart(part)) {
    return t('scripts.errors.schema.at', {
      where,
      what: t('scripts.errors.schema.notObject'),
    });
  }

  const what = partReason(t, issue.code, field, part);

  return t('scripts.errors.schema.at', { where, what });
}

/** Every issue of one schema field (paths start with the field's key), in plain words, joined into one reason. */
export function scriptSchemaReason(
  t: LibraryTranslator,
  issues: readonly z.core.$ZodIssue[],
  value: unknown,
): string {
  return issues.map((issue) => issueReason(t, issue, value)).join('; ');
}
