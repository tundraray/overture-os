import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';

import { readJsonFile, writeJsonFile } from './json-file';

const InstallationSchema = z.object({ installationId: z.uuid() });
const INSTALLATION_FILE = 'Installation file';

/** The number of this installation, the same for every employee who signs in here; the first call creates it. */
export async function readInstallationId(): Promise<string> {
  const file = join(app.getPath('userData'), 'installation.json');
  const saved = await readJsonFile(file, InstallationSchema, INSTALLATION_FILE);
  if (saved !== undefined) return saved.installationId;

  const installationId = randomUUID();
  await writeJsonFile(file, { installationId }, INSTALLATION_FILE);
  return installationId;
}
