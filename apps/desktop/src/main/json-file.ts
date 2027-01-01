import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { z } from 'zod';

/**
 * The value a file of the app's data holds; `undefined` — there is no file. `what` names the file in the errors, which
 * hold no path and no content: they reach the log.
 */
export async function readJsonFile<T>(
  file: string,
  schema: z.ZodType<T>,
  what: string,
): Promise<T | undefined> {
  let text: string;

  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') return undefined;

    throw new Error(`${what} not read: ${code}`);
  }

  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw new Error(`${what} not read: broken content`);
  }
}

export async function writeJsonFile(
  file: string,
  value: unknown,
  what: string,
): Promise<void> {
  try {
    await mkdir(dirname(file), { recursive: true });
    // A write cut short leaves the previous file whole.
    await writeFile(`${file}.new`, JSON.stringify(value));
    await rename(`${file}.new`, file);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    throw new Error(`${what} not written: ${code}`);
  }
}

/** One change at a time: each is made over what the one before it left. */
let changes = Promise.resolve();

/** Gives what the file holds after the change. */
export function changeJsonFile<T>(
  file: string,
  schema: z.ZodType<T>,
  what: string,
  change: (saved: T | undefined) => T,
): Promise<T> {
  const changed = changes.then(async () => {
    const value = change(await readJsonFile(file, schema, what));
    await writeJsonFile(file, value, what);
    return value;
  });

  changes = changed.then(
    () => {},
    () => {},
  );

  return changed;
}
