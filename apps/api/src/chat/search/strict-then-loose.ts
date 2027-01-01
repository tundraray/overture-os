/** Reads by the strict query and, when it finds nothing and `mayRetry` holds, again by the loose one. */
export async function strictThenLoose<
  Input extends { readonly loose: boolean },
  Row,
>(
  input: Input,
  mayRetry: boolean,
  read: (input: Input) => Promise<Row[]>,
): Promise<{ readonly rows: Row[]; readonly loose: boolean }> {
  const rows = await read(input);
  if (rows.length > 0 || !mayRetry) return { rows, loose: input.loose };

  return { rows: await read({ ...input, loose: true }), loose: true };
}
