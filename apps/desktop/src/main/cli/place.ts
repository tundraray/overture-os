import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { z } from 'zod';

import { apiErrorFields } from '@overture-os/client';
import type { Logger } from '@overture-os/common';
import type {
  FileSummary,
  PlaceFolder,
  PreparedPlace,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';
import { employeeFolder, readProject } from '../employee-projects';
import { isFile } from '../find-program';
import { changeJsonFile, readJsonFile, writeJsonFile } from '../json-file';
import { failureText } from '../project-folder/action-error';
import { folderOpens } from '../project-folder/folder-path';

import type { CliSession } from './adapter';

/** The folder of a conversation with a CLI and the files given to it. */
const PlaceSchema = z.object({
  folder: z.string(),
  /** A turn has started here: the session of the CLI is bound to the folder, which no longer changes. */
  used: z.boolean(),
  /** The names on the disk by the ids of the files. */
  files: z.record(z.string(), z.string()),
});

export type Place = z.infer<typeof PlaceSchema>;

export type SavedPlace =
  | { status: 'ready'; place: Place }
  | { status: 'folder_not_chosen' | 'folder_unavailable' }
  | Extract<PreparedPlace, { status: 'file_not_saved' }>;

const SessionSchema: z.ZodType<CliSession> = z.object({
  id: z.string(),
  signInsShown: z.array(z.string()),
});

const PLACE_FILE = 'Place file';
const SESSION_FILE = 'CLI session file';
const NAME_LENGTH = 80;

/** Ids come from outside and may hold what a file name may not. */
const nameOf = (id: string) =>
  createHash('sha256').update(id).digest('hex').slice(0, 32);

const placeFolder = (userId: string, placeId: string) =>
  join(employeeFolder(userId), 'places', nameOf(placeId));

const placeFile = (userId: string, placeId: string) =>
  join(placeFolder(userId, placeId), 'place.json');

const sessionFile = (userId: string, conversationId: string) =>
  join(
    employeeFolder(userId),
    'cli-sessions',
    `${nameOf(conversationId)}.json`,
  );

/** Where the files of the place lie; each in a folder of its own, so that equal names do not meet. */
export const filesFolder = (userId: string, placeId: string): string =>
  join(placeFolder(userId, placeId), 'files');

/** A name every system takes: no parts of a path, no device of Windows, no dots at the end. */
function safeName(name: string): string {
  const plain = name.replaceAll(/[<>:"/\\|?*\p{Cc}]/gu, '_');
  const extension = extname(plain).slice(0, 20);
  const short = basename(plain, extension).slice(0, NAME_LENGTH) + extension;
  const whole = short.replace(/[. ]+$/, '');
  return /^$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(whole)
    ? `_${whole}`
    : whole;
}

export const readPlace = (
  userId: string,
  placeId: string,
): Promise<Place | undefined> =>
  readJsonFile(placeFile(userId, placeId), PlaceSchema, PLACE_FILE);

/** The folder a command with the place works in; `null` — it was never prepared here. */
export const placeOf = async (
  userId: string,
  placeId: string,
): Promise<string | null> => (await readPlace(userId, placeId))?.folder ?? null;

/** From now on the folder of the prepared place stays. */
export async function keepFolder(
  userId: string,
  placeId: string,
): Promise<void> {
  await changeJsonFile(
    placeFile(userId, placeId),
    PlaceSchema,
    PLACE_FILE,
    (saved) => PlaceSchema.parse({ ...saved, used: true }),
  );
}

export const readSession = (
  userId: string,
  conversationId: string,
): Promise<CliSession | undefined> =>
  readJsonFile(
    sessionFile(userId, conversationId),
    SessionSchema,
    SESSION_FILE,
  );

export const saveSession = (
  userId: string,
  conversationId: string,
  session: CliSession,
): Promise<void> =>
  writeJsonFile(sessionFile(userId, conversationId), session, SESSION_FILE);

/** The server did not give a file; the message is for the employee. */
class DownloadError extends Error {}

async function download(
  file: FileSummary,
  target: string,
  send: AskServer,
  signal: AbortSignal,
): Promise<void> {
  const response = await send(`/api/files/${file.id}/content`, {
    method: 'GET',
    signal,
  });

  if (!response.ok) {
    const refusal = apiErrorFields(
      await response.json().catch(() => undefined),
    );

    throw new DownloadError(
      refusal?.bodyMessage ?? `The server answered ${response.status}.`,
    );
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

/** A folder that already serves a session stays; otherwise the source decides, and without one the saved folder. */
async function folderFor(
  saved: Place | undefined,
  source: PlaceFolder | null,
  userId: string,
): Promise<string | null> {
  if (saved?.used || source === null) return saved?.folder ?? null;
  if ('folder' in source) return source.folder;

  return (await readProject(userId, source.projectId)).folder;
}

/**
 * Remembers the folder and downloads the files of a conversation before its message leaves the window or its turn
 * starts. A file that is not saved leaves the place as it was.
 */
export async function preparePlace(
  {
    placeId,
    source,
    files,
  }: {
    placeId: string;
    source: PlaceFolder | null;
    files: readonly FileSummary[];
  },
  {
    userId,
    send,
    signal,
    logger,
  }: { userId: string; send: AskServer; signal: AbortSignal; logger: Logger },
): Promise<SavedPlace> {
  const saved = await readPlace(userId, placeId);
  const folder = await folderFor(saved, source, userId);
  if (folder === null) return { status: 'folder_not_chosen' };
  if (!(await folderOpens(folder))) return { status: 'folder_unavailable' };

  const names: Place['files'] = {};

  for (const file of files) {
    const name = safeName(file.name);
    const target = join(filesFolder(userId, placeId), file.id, name);
    names[file.id] = name;
    if (saved?.files[file.id] === name && (await isFile(target))) continue;

    try {
      await download(file, target, send, signal);
    } catch (error) {
      const reason =
        error instanceof DownloadError ? error.message : failureText(error);

      // The original message may hold the path.
      logger.info('file of a place not saved', {
        fileId: file.id,
        errorName: (error as Error).name,
        code: (error as NodeJS.ErrnoException).code,
      });

      return {
        status: 'file_not_saved',
        file: file.name,
        reason: reason ?? 'The server is unavailable.',
      };
    }
  }

  const place = await changeJsonFile(
    placeFile(userId, placeId),
    PlaceSchema,
    PLACE_FILE,
    (now) => ({
      folder: now?.used ? now.folder : folder,
      used: now?.used ?? false,
      files: { ...now?.files, ...names },
    }),
  );

  logger.info('place prepared', { files: files.length });
  return { status: 'ready', place };
}
