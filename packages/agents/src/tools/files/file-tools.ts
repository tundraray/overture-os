import type { Logger } from '@overture-os/common';
import { READ_FILE_TOOL, SAVE_FILE_TOOL } from '@overture-os/contracts';
import type { SettingsRepository } from '@overture-os/db';
import { z } from 'zod';

import { FILE_NOT_FOUND, FILE_NOT_TEXT } from '../../files/agent-files';
import type { ConversationFiles } from '../../files/conversation-files';
import { FileNameSchema } from '../../files/file-rules';
import { pageOf, readToolResultSettings } from '../results/large-result';
import type {
  InCommitAgentTool,
  OutsideAgentTool,
  ToolRunResult,
} from '../tool';

const ReadFileArgsSchema = z.object({
  fileId: z
    .string()
    .min(1)
    .describe('The id of the file, as the line about it names it.'),
  offset: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe(
      'The first line to read: a whole number, 1 = the first line. A page names the offset of the next one.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      'At most this many lines: a whole number from 1. Without it, as many lines as one page holds.',
    ),
});
type ReadFileArgs = z.infer<typeof ReadFileArgsSchema>;

const SaveFileArgsSchema = z.object({
  name: FileNameSchema.describe(
    'The file name with its extension, such as incidents.csv: .csv, .md and .json get their own type, any other is plain text.',
  ),
  content: z.string().describe('The whole text of the file.'),
});
type SaveFileArgs = z.infer<typeof SaveFileArgsSchema>;

const READ_DESCRIPTION =
  'Reads a part of a text file of this conversation by its id: lines from offset (1 = first), at most limit lines ' +
  'and at most one page of a bounded size. The answer starts with a line that says which lines you got and where ' +
  'the next page starts. You can read the files attached to your messages, the files you saved and the files you ' +
  'were given; for a summary or an analysis read every page, or say which lines you read.';

const SAVE_DESCRIPTION =
  'Saves a text as a file of this conversation that the employee can download, such as a table as CSV or a report ' +
  'as Markdown. Each call saves a new file, even under a name already used. The answer names the id of the file.';

const toolError = (text: string): ToolRunResult => ({
  kind: 'done',
  outcome: 'tool_error',
  text,
});

export interface FileToolsDeps {
  readonly files: Pick<ConversationFiles, 'ofAgent' | 'agentText' | 'save'>;
  /** The key `tool_result_settings`, read on every call: one page limit for every reading tool. */
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
  readonly logger: Logger;
}

/**
 * `read_file` and `save_file` (conversation-files KD-5): every agent's own tools. The caller's agent and owner come
 * from `ToolCaller`; a file the agent's history does not refer to reads as a missing one (KD-2). The log names the
 * file by id, name and size, never its text, a page or `content` (NFR-01).
 */
export function createFileTools(
  deps: FileToolsDeps,
): [OutsideAgentTool<ReadFileArgs>, InCommitAgentTool<SaveFileArgs>] {
  const { files, settingsRows, logger } = deps;

  const read: OutsideAgentTool<ReadFileArgs> = {
    name: READ_FILE_TOOL,
    readOnly: true,
    description: READ_DESCRIPTION,
    argsSchema: ReadFileArgsSchema,
    mode: 'outside',
    async execute({ args, caller, callId }) {
      const startedAt = Date.now();
      const found = await files.agentText(
        await files.ofAgent(caller.agentId),
        caller.ownerId,
        args.fileId,
      );
      const logged = {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        fileId: args.fileId,
        offset: args.offset,
      };
      if (found.kind !== 'text') {
        logger.info('file read', {
          ...logged,
          found: found.kind !== 'not_found',
          kind: found.kind === 'not_text' ? found.file.kind : null,
          durationMs: Date.now() - startedAt,
        });
        return toolError(
          found.kind === 'not_found' ? FILE_NOT_FOUND : FILE_NOT_TEXT,
        );
      }
      const { readMaxTokens } = await readToolResultSettings(settingsRows);
      const page = pageOf(found.text, {
        offset: args.offset,
        ...(args.limit === undefined ? {} : { limit: args.limit }),
        maxTokens: readMaxTokens,
      });
      logger.info('file read', {
        ...logged,
        found: true,
        name: found.file.name,
        kind: found.file.kind,
        size: found.file.size,
        lastLine: page.kind === 'page' ? page.lastLine : null,
        totalLines: page.kind === 'page' ? page.totalLines : page.total,
        durationMs: Date.now() - startedAt,
      });
      return page.kind === 'page'
        ? { kind: 'done', outcome: 'success', text: page.text }
        : toolError(
            `offset ${args.offset} is past the last line ${page.total}`,
          );
    },
  };

  const save: InCommitAgentTool<SaveFileArgs> = {
    name: SAVE_FILE_TOOL,
    description: SAVE_DESCRIPTION,
    argsSchema: SaveFileArgsSchema,
    mode: 'in_commit',
    // The content is the file's text: the log keeps only its name.
    loggedArgs: ({ name }) => ({ name }),
    async execute({ args, caller, callId }) {
      const written = await files.save({
        ownerId: caller.ownerId,
        agentId: caller.agentId,
        name: args.name,
        content: args.content,
      });
      const logged = {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        name: args.name,
      };
      if (written.kind === 'too_large') {
        logger.info('file not saved: larger than the limit', {
          ...logged,
          size: Buffer.byteLength(args.content, 'utf8'),
          limitMb: written.limitMb,
        });
        return toolError(`file is larger than ${written.limitMb} MB`);
      }
      const { file } = written;
      logger.info('file saved', {
        ...logged,
        fileId: file.id,
        mediaType: file.mediaType,
        size: file.size,
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: `Saved file ${file.id} "${file.name}", ${file.size} bytes.`,
        file,
      };
    },
  };

  return [read, save];
}
