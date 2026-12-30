import {
  ClockIcon,
  KeyRoundIcon,
  LibraryBigIcon,
  ShapesIcon,
  type LucideIcon,
} from 'lucide-react';

import type { ShellRoute } from '@overture-os/client';

import { PROJECT_ICON } from '../../project-icon';
import { TRACKER_ICON } from '../../tracker-icon';
import type { ShellTranslator } from '../../translators';

type Section = {
  Icon: LucideIcon;
  /** Its name in the `shell` texts. */
  label: Parameters<ShellTranslator>[0];
};

/** The employee's sections as the rail, the user menu and a window's tab name and draw them. */
export const SECTIONS = {
  projects: { Icon: PROJECT_ICON, label: 'sidebar.projects' },
  tasks: { Icon: TRACKER_ICON, label: 'sidebar.tasks' },
  library: { Icon: LibraryBigIcon, label: 'sidebar.library' },
  space: { Icon: ShapesIcon, label: 'sidebar.space' },
  schedules: { Icon: ClockIcon, label: 'sidebar.schedules' },
  account: { Icon: KeyRoundIcon, label: 'userMenu.myAccess' },
} as const satisfies Record<string, Section>;

const SECTION_OF: Partial<Record<ShellRoute['kind'], keyof typeof SECTIONS>> = {
  projects: 'projects',
  project: 'projects',
  tracker: 'tasks',
  trackerTask: 'tasks',
  library: 'library',
  space: 'space',
  document: 'space',
  file: 'space',
  app: 'space',
  schedules: 'schedules',
  schedule: 'schedules',
  account: 'account',
};

/** The section a screen belongs to: its list or a page inside it. */
export const sectionOf = ({ kind }: ShellRoute): Section | undefined => {
  const id = SECTION_OF[kind];
  return id && SECTIONS[id];
};
