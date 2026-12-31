import {
  cliOf,
  projectIdOfTarget,
  type CliChip,
  type CliSend,
  type ComposerSeed,
  type FeedStore,
  type SeedTarget,
} from '@overture-os/client';
import type {
  CliExecutor,
  PlaceFolder,
  PreparedPlace,
} from '@overture-os/contracts';

import type { CliOnComputer } from '../../../app-platform';

type RefusedPlace = Exclude<PreparedPlace, { status: 'ready' }>;

/** The computer did not prepare the folder or a file of a message, so the message did not go. */
export class PlaceError extends Error {
  override name = 'PlaceError';
  constructor(
    readonly place: RefusedPlace,
    readonly executor: CliExecutor,
    /** The folder, where the window knows its path. */
    readonly folder: string | null,
  ) {
    super(place.status);
  }
}

type Source = { source: PlaceFolder | null; folder: string | null };

/**
 * What a message for a CLI carries besides its text; `undefined` — the conversation is not with a CLI. `chip` — the CLI
 * the message starts a new chat with, `from` — the field it was written in, which keeps the chosen folder and model.
 */
export function cliSendOf(
  feed: FeedStore,
  {
    composerSeed,
    threadId,
    from,
    chip,
    computer,
  }: {
    composerSeed: ComposerSeed;
    threadId: SeedTarget;
    from: SeedTarget;
    chip: CliChip | undefined;
    computer: CliOnComputer | undefined;
  },
): CliSend | undefined {
  const { view, startingCli } = feed.getState();
  const cli = cliOf(view);
  const executor = chip?.cli ?? cli?.executor ?? startingCli;
  if (executor === null || computer === undefined) return undefined;

  const placeId = cli?.placeId ?? threadId;
  const { cliChoices, folders } = composerSeed.getState();

  const sourceOf = async (): Promise<Source> => {
    if (chip === undefined) {
      const folder = await computer.placeOf(placeId);
      return { source: folder === null ? null : { folder }, folder };
    }

    const projectId = projectIdOfTarget(from);
    if (projectId !== null) return { source: { projectId }, folder: null };

    const folder = folders.get(from) ?? null;
    return { source: folder === null ? null : { folder }, folder };
  };

  return {
    start: chip,
    choice:
      cliChoices.get(from) ??
      (chip === undefined ? undefined : { model: null, effort: null }),
    prepare: async (files) => {
      if (chip === undefined && files.length === 0) return;

      const { source, folder } = await sourceOf();

      const place: PreparedPlace =
        source === null
          ? { status: 'folder_not_chosen' }
          : await computer.preparePlace(placeId, source, [...files]);

      if (place.status !== 'ready') {
        throw new PlaceError(place, executor, folder);
      }
    },
  };
}

/** The error of a message whose folder is not there: chosen anew, it goes. */
export const isFolderError = (error: unknown): error is PlaceError =>
  error instanceof PlaceError && error.place.status !== 'file_not_saved';
