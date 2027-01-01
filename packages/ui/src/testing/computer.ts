import type { CliState } from '@overture-os/contracts';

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

/** The Desktop app's computer: both CLIs in one state, and every conversation keeps its folder there. */
export const cliOnComputer = (state: CliState): CliOnComputer => ({
  state: () => Promise.resolve(state),
  check: () => Promise.resolve(state),
  chooseFolder: () => Promise.resolve(null),
  preparePlace: () => Promise.resolve({ status: 'ready' }),
  placeOf: () => Promise.resolve('D:\\Work\\Reports'),
});
