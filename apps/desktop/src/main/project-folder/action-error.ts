/** A failure the agent and the employee read as it is: its text never holds the full path of the folder. */
export class ActionError extends Error {}

const FILE_FAILURES: Partial<Record<string, string>> = {
  ENOENT: 'There is no such file.',
  EISDIR: 'This is a folder, not a file.',
  EEXIST: 'There is already a file with this name.',
  EACCES: 'The system denied access to the file.',
  EPERM: 'The system denied access to the file.',
  EBUSY: 'Another program holds the file.',
};

/** The text of a failed action; the system's own messages hold full paths. `undefined` — a defect of the app. */
export function failureText(error: unknown): string | undefined {
  if (error instanceof ActionError) return error.message;
  if (!(error instanceof Error) || !('code' in error)) return undefined;

  const code = String(error.code);
  return FILE_FAILURES[code] ?? `The system could not do this: ${code}.`;
}
