import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import { ProjectPreferencesSchema } from '@overture-os/contracts';
import type { ProjectOnComputer } from '@overture-os/ui';

const ProjectFileSchema = z.object({
  folder: z.string().nullable(),
  sidebar: ProjectPreferencesSchema,
});

export const employeeFolder = (userId: string): string =>
  join(app.getPath('userData'), 'profiles', userId);

const projectsFolder = (userId: string) =>
  join(employeeFolder(userId), 'projects');

const projectFile = (userId: string, projectId: string) =>
  join(projectsFolder(userId), `${projectId}.json`);

/** What this computer keeps of a project for one employee. The errors name no path and no content: they reach the log. */
export async function readProject(
  userId: string,
  projectId: string,
): Promise<ProjectOnComputer> {
  let text: string;
  try {
    text = await readFile(projectFile(userId, projectId), 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') return { folder: null, sidebar: {} };
    throw new Error(`Project file not read: ${code}`);
  }
  try {
    return ProjectFileSchema.parse(JSON.parse(text));
  } catch {
    throw new Error('Project file not read: broken content');
  }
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
    const file = projectFile(userId, projectId);
    try {
      await mkdir(projectsFolder(userId), { recursive: true });
      // A write cut short leaves the previous file whole.
      await writeFile(`${file}.new`, JSON.stringify(next));
      await rename(`${file}.new`, file);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      throw new Error(`Project file not written: ${code}`);
    }
  });
  changes = changed.catch(() => {});
  return changed;
}
