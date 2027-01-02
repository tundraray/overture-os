import type { CliSnapshot, CliState } from '@overture-os/contracts';

import type {
  CliOnComputer,
  ProjectFileChoice,
  ProjectsOnComputer,
} from '../lib/app-platform';

/** The Desktop app's computer: a project's folder on it and the file its window chooses. */
export const projectsOnComputer = ({
  folder = 'D:\\Work\\Reports',
  picked = { status: 'cancelled' },
}: {
  /** `null` — not chosen yet. */
  folder?: string | null;
  picked?: ProjectFileChoice;
} = {}): ProjectsOnComputer => ({
  read: () => Promise.resolve({ folder, sidebar: {} }),
  chooseFolder: () => Promise.resolve(null),
  chooseFile: () => Promise.resolve(picked),
  saveSidebar: () => Promise.resolve(),
});

/** The Desktop app's computer: both CLIs in one state, every conversation keeps its folder there; it leads `led`, or none. */
export const cliOnComputer = (
  state: CliState,
  led: CliSnapshot | null = null,
): CliOnComputer => ({
  state: () => Promise.resolve(state),
  check: () => Promise.resolve(state),
  chooseFolder: () => Promise.resolve(null),
  preparePlace: () => Promise.resolve({ status: 'ready' }),
  placeOf: () => Promise.resolve('D:\\Work\\Reports'),
  conversations: {
    open: () => Promise.resolve(led),
    send: () => Promise.resolve(),
    interrupt: () => Promise.resolve(),
    compact: () => Promise.resolve(),
    decide: () => Promise.resolve('gone'),
    choose: () => Promise.resolve(),
    sendHeld: () => Promise.resolve(),
    deleteHeld: () => Promise.resolve(),
    onChange: () => () => {},
  },
});
