import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';

import { ProjectPreferencesSchema } from '@overture-os/contracts';
import type { ProjectOnComputer } from '@overture-os/ui';

import { changeJsonFile, readJsonFile } from './json-file';

const ProjectFileSchema = z.object({
  folder: z.string().nullable(),
  sidebar: ProjectPreferencesSchema,
});

const PROJECT_FILE = 'Project file';

export const employeeFolder = (userId: string): string =>
  join(app.getPath('userData'), 'profiles', userId);

const projectFile = (userId: string, projectId: string) =>
  join(employeeFolder(userId), 'projects', `${projectId}.json`);

const NOTHING_SAVED: ProjectOnComputer = { folder: null, sidebar: {} };

/** What this computer keeps of a project for one employee. */
export async function readProject(
  userId: string,
  projectId: string,
): Promise<ProjectOnComputer> {
  const saved = await readJsonFile(
    projectFile(userId, projectId),
    ProjectFileSchema,
    PROJECT_FILE,
  );

  return saved ?? NOTHING_SAVED;
}

export async function changeProject(
  userId: string,
  projectId: string,
  change: (project: ProjectOnComputer) => ProjectOnComputer,
): Promise<void> {
  await changeJsonFile(
    projectFile(userId, projectId),
    ProjectFileSchema,
    PROJECT_FILE,
    (saved) => change(saved ?? NOTHING_SAVED),
  );
}
