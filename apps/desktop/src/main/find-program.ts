import { stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

export const isFile = (path: string): Promise<boolean> =>
  stat(path).then(
    (info) => info.isFile(),
    () => false,
  );

/** The first file of `PATH` with one of the names, by its full path. */
export async function findOnPath(
  names: readonly string[],
): Promise<string | undefined> {
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const directory = entry.replaceAll('"', '');
    if (!isAbsolute(directory)) continue;

    for (const name of names) {
      const file = join(directory, name);
      if (await isFile(file)) return file;
    }
  }

  return undefined;
}
