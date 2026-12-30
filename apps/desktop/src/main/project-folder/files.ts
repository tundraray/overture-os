import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type {
  ProjectFolderArgs,
  ProjectFolderValue,
} from '@overture-os/contracts';
import { ActionError } from './action-error';
import { requireInFolder } from './folder-path';

const TEXT_LIMIT_BYTES = 512 * 1024;

/** The whole text with its byte order mark, so that a changed file keeps it. */
async function readText(file: string): Promise<string> {
  const info = await stat(file);
  if (!info.isFile()) throw new ActionError('This is not a file.');
  if (info.size > TEXT_LIMIT_BYTES)
    throw new ActionError(
      'The file is larger than 512 KB and is not read as text. Add it to the conversation with add_file.',
    );
  const bytes = await readFile(file);
  try {
    if (!bytes.includes(0))
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        bytes,
      );
  } catch {
    // Bytes that are not UTF-8 are refused together with binary ones.
  }
  throw new ActionError(
    'The file is not UTF-8 text. Add it to the conversation with add_file.',
  );
}

export async function readFolderFile(
  folder: string,
  { path }: ProjectFolderArgs<'read_file'>,
): Promise<ProjectFolderValue<'read_file'>> {
  const { full } = await requireInFolder(folder, path);
  return readText(full);
}

export async function writeFolderFile(
  folder: string,
  args: ProjectFolderArgs<'write_file'>,
): Promise<ProjectFolderValue<'write_file'>> {
  const { full, path } = await requireInFolder(folder, args.path);
  if (args.replace === '') {
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, args.text, { flag: 'wx' });
    return { path, change: 'created' };
  }
  const before = await readText(full);
  // A model writes \n whatever the file holds; the file keeps the line ends it has.
  const lineEnd = before.includes('\r\n') ? '\r\n' : '\n';
  const replace = args.replace.replaceAll(/\r?\n/g, lineEnd);
  const text = args.text.replaceAll(/\r?\n/g, lineEnd);
  const at = before.indexOf(replace);
  if (at === -1)
    throw new ActionError(
      'The file does not hold the fragment to replace, and it was not changed. Read the file again.',
    );
  if (before.includes(replace, at + 1))
    throw new ActionError(
      'The fragment to replace stands in the file more than once, and the file was not changed. Take more of the text around it.',
    );
  await writeFile(
    full,
    before.slice(0, at) + text + before.slice(at + replace.length),
  );
  return { path, change: 'modified' };
}
