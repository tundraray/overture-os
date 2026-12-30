import { z } from 'zod';

import { FileSummarySchema } from './files';

/**
 * The actions of the shipped plugin `project_folder`: what each takes and returns. The desktop app runs them, the
 * server passes them through and the interface shows them. A path is relative to the project's folder, its parts
 * divided by `/`.
 */

const PathSchema = z.string().min(1);

const PathArgsSchema = z.object({ path: PathSchema });

/** The state of a file against the last commit; a renamed one also has its previous path. */
export const ChangedFileSchema = z.discriminatedUnion('status', [
  z.object({
    path: PathSchema,
    status: z.enum(['added', 'modified', 'deleted']),
  }),
  z.object({
    path: PathSchema,
    status: z.literal('renamed'),
    from: PathSchema,
  }),
]);
export type ChangedFile = z.infer<typeof ChangedFileSchema>;

/** Every action by its name: the arguments of its call and the value of a successful one. */
export const PROJECT_FOLDER_ACTIONS = {
  find_files: {
    /** `pattern` — the mask of the path; `text` — the text to find in the files, empty to find by the path alone. */
    args: z.object({ pattern: z.string().min(1), text: z.string() }),
    value: z.object({
      /** One entry per file, or per line that holds the text. */
      files: z.array(
        z.object({
          path: PathSchema,
          match: z
            .object({ line: z.number().int().positive(), text: z.string() })
            .optional(),
        }),
      ),
      /** The search stopped at a limit: there may be more. */
      incomplete: z.boolean(),
    }),
  },
  read_file: {
    args: PathArgsSchema,
    /** The text of the file. */
    value: z.string(),
  },
  write_file: {
    /** `replace` — the fragment `text` takes the place of, empty to create the file. */
    args: z.object({
      path: PathSchema,
      replace: z.string(),
      text: z.string(),
    }),
    value: z.object({
      path: PathSchema,
      change: z.enum(['created', 'modified']),
    }),
  },
  run_program: {
    /** `command` — the line for the system shell. */
    args: z.object({ command: z.string().min(1) }),
    /** A failed program ends the call as an error whose text is this value as JSON. */
    value: z.object({
      /** `null` — the program was stopped before it ended. */
      exitCode: z.number().int().nullable(),
      output: z.string(),
    }),
  },
  add_file: {
    args: PathArgsSchema,
    /** The file as the conversation keeps it. */
    value: FileSummarySchema,
  },
  list_changes: {
    args: z.object({}),
    value: z.discriminatedUnion('repository', [
      z.object({ repository: z.literal(false) }),
      z.object({
        repository: z.literal(true),
        files: z.array(ChangedFileSchema),
        /** How many changed files the list leaves out. */
        more: z.number().int().nonnegative(),
      }),
    ]),
  },
} as const satisfies Record<
  string,
  { readonly args: z.ZodObject; readonly value: z.ZodType }
>;

export type ProjectFolderAction = keyof typeof PROJECT_FOLDER_ACTIONS;
export type ProjectFolderArgs<Action extends ProjectFolderAction> = z.infer<
  (typeof PROJECT_FOLDER_ACTIONS)[Action]['args']
>;
export type ProjectFolderValue<Action extends ProjectFolderAction> = z.infer<
  (typeof PROJECT_FOLDER_ACTIONS)[Action]['value']
>;

/** The name of an action the plugin declares. */
export function isProjectFolderAction(
  name: string,
): name is ProjectFolderAction {
  return Object.hasOwn(PROJECT_FOLDER_ACTIONS, name);
}
