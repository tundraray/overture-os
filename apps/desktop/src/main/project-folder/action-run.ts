import type { CommandRun } from '../command-channel';

/** What every action of the folder works with. */
export type ActionRun = CommandRun & { folder: string };
