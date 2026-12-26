import { DocumentIdSchema } from '@overture-os/contracts';

/**
 * The number of a document or of its version from its string form, as the document routes take it, or `undefined`:
 * the round trip rejects forms `Number()` accepts (" 12", "1e3", "012"), so a bad one never reaches Postgres.
 */
export function documentNumber(value: string): number | undefined {
  const number = Number(value);
  return String(number) === value && DocumentIdSchema.safeParse(number).success
    ? number
    : undefined;
}
