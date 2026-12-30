import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { apiErrorFields, fileUpload } from '@overture-os/client';
import type {
  ProjectFolderArgs,
  ProjectFolderValue,
} from '@overture-os/contracts';
import { ActionError } from './action-error';
import type { ActionRun } from './action-run';
import { requireInFolder } from './folder-path';

/** Sends a request to the company's server in the employee's session. */
export type SendToServer = (
  path: string,
  init: { method: 'POST'; body: FormData; signal: AbortSignal },
) => Promise<Response>;

/** Uploads the file to the conversation; the server decides whether it is too large. */
export async function addFile(
  { path: asked }: ProjectFolderArgs<'add_file'>,
  { folder, deadline, signal }: ActionRun,
  send: SendToServer,
): Promise<ProjectFolderValue<'add_file'>> {
  const { full, path } = await requireInFolder(folder, asked);
  const bytes = await readFile(full);
  const upload = fileUpload(new File([bytes], posix.basename(path)));
  const timeLeft = AbortSignal.timeout(Math.max(0, deadline - Date.now()));
  let answer: Response;
  try {
    answer = await send(upload.path, {
      method: upload.method,
      body: upload.body,
      signal: AbortSignal.any([signal, timeLeft]),
    });
  } catch (cause) {
    signal.throwIfAborted();
    throw new ActionError('The file did not reach the server.', { cause });
  }
  if (answer.ok) return upload.schema.parse(await answer.json());
  const refusal = apiErrorFields(await answer.json().catch(() => undefined));
  throw new ActionError(
    refusal?.limitMb === undefined
      ? `The server did not take the file: ${refusal?.code ?? answer.status}.`
      : `The file is larger than ${refusal.limitMb} MB, the limit of a conversation file.`,
  );
}
