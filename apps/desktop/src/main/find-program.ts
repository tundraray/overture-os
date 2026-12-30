import { realpath, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { contains } from './project-folder/folder-path';

export const isFile = (path: string): Promise<boolean> =>
  stat(path).then(
    (info) => info.isFile(),
    () => false,
  );

/** The first file of `PATH` with one of the names, by its full path. A file of `folder` itself does not count. */
export async function findOnPath(
  names: readonly string[],
  folder: string | null,
): Promise<string | undefined> {
  const project = folder === null ? [] : [folder, await realpath(folder)];
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const directory = entry.replaceAll('"', '');
    if (!isAbsolute(directory)) continue;
    for (const name of names) {
      const file = join(directory, name);
      if (!(await isFile(file))) continue;
      const places = [file, await realpath(file)];
      if (!project.some((own) => places.some((place) => contains(own, place))))
        return file;
    }
  }
  return undefined;
}
