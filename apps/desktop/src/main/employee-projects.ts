import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import { ProjectPreferencesSchema } from '@overture-os/contracts';
import type { ProjectOnComputer } from '@overture-os/ui';
import { readJsonFile, writeJsonFile } from './json-file';

const ProjectFileSchema = z.object({
  folder: z.string().nullable(),
  sidebar: ProjectPreferencesSchema,
});

const PROJECT_FILE = 'Project file';

export const employeeFolder = (userId: string): string =>
  join(app.getPath('userData'), 'profiles', userId);

const projectFile = (userId: string, projectId: string) =>
  join(employeeFolder(userId), 'projects', `${projectId}.json`);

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
  return saved ?? { folder: null, sidebar: {} };
}

/** One change at a time: each is made over what the one before it left. */
let changes = Promise.resolve();

export function changeProject(
  userId: string,
  projectId: string,
  change: (project: ProjectOnComputer) => ProjectOnComputer,
): Promise<void> {
  const changed = changes.then(async () => {
    const next = change(await readProject(userId, projectId));
    await writeJsonFile(projectFile(userId, projectId), next, PROJECT_FILE);
  });
  changes = changed.catch(() => {});
  return changed;
}
