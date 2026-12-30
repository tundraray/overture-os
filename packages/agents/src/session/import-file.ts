import {
  chosenRecords,
  mentionedRootOf,
  THREAD_TITLE_MAX_LENGTH,
} from '@overture-os/contracts';
import { holdsNul } from '@overture-os/db';

import { FileNameSchema } from '../files/file-rules';

import {
  ExportFileSchema,
  hasRepeats,
  withoutCallComputers,
  type ExportEntry,
  type ExportFile,
} from './export-file';
import { filesWithoutOpenDocument } from './history-entries';

/** Why a text is not an export file, for the log; the user gets one answer, IMPORT_INVALID. */
export type ImportInvalidReason =
  'not_json' | 'not_export_file' | 'repeated_call' | 'file_name';

/**
 * The export file a text holds, parsed strictly (history-organisation DD «Input Validation»): JSON, the schema of the
 * export file with each entry checked by the schema of its kind, and each file's name by the rule of a conversation
 * file name, trimmed as an upload's.
 */
export function parseImportFile(
  text: string,
):
  | { readonly kind: 'file'; readonly file: ExportFile }
  | { readonly kind: 'invalid'; readonly reason: ImportInvalidReason } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: 'invalid', reason: 'not_json' };
  }
  // An export never holds U+0000: the database takes none.
  if (holdsNul(json)) return { kind: 'invalid', reason: 'not_export_file' };
  const parsed = exportFileOf(json);
  if (parsed === null || !parsed.success)
    return { kind: 'invalid', reason: 'not_export_file' };
  if (hasRepeats(callIdsOf(parsed.data.entries)))
    return { kind: 'invalid', reason: 'repeated_call' };
  const files = [];
  for (const file of parsed.data.files) {
    const name = FileNameSchema.safeParse(file.name);
    if (!name.success) return { kind: 'invalid', reason: 'file_name' };
    files.push({ ...file, name: name.data });
  }
  return { kind: 'file', file: { ...parsed.data, files } };
}

/**
 * The ids of the calls the entries make. An import takes each id once, for the second call of an id would never close;
 * an export still gives out an old conversation that has repeats.
 */
function callIdsOf(entries: readonly ExportEntry[]): string[] {
  return entries.flatMap(({ kind, content }) => {
    if (kind === 'model_answer')
      return content.toolCalls.map(({ callId }) => callId);
    return kind === 'procedure_operation' || kind === 'action_call'
      ? [content.call.callId]
      : [];
  });
}

/**
 * The schema's verdict on a parsed text; `null` when a value is nested deeper than the schema's recursive check of a
 * JSON value can go — such a text is not an export file either.
 */
function exportFileOf(json: unknown) {
  try {
    return ExportFileSchema.safeParse(json);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * The entries as an import writes them (history-organisation KD-6): what ties them to the source's other rows or to
 * the source's model stays behind — the computers of the source's owner, the schedule mark, the plan mode and the context of a message, the subagent tasks of a
 * delegated call (its children are not in the file, so an open one closes as interrupted like any other call) and
 * the reasoning parts of a model answer: without the source's signature a provider may refuse them on the next turn.
 * The order of the answer's parts names the reasoning, so it goes too.
 */
export function importedEntries(
  entries: readonly ExportEntry[],
): ExportEntry[] {
  return entries.map(withoutCallComputers).map((entry): ExportEntry => {
    switch (entry.kind) {
      case 'task':
      case 'user_message':
        return {
          ...entry,
          content: {
            ...entry.content,
            tools: chosenRecords(entry.content.tools),
            schedule: null,
            files: filesWithoutOpenDocument(entry.content),
            context: null,
            installationId: null,
          },
        };
      case 'tool_sent': {
        const { taskIds: _taskIds, ...content } = entry.content;
        return { ...entry, content };
      }
      case 'model_answer': {
        const {
          reasoning: _reasoning,
          parts: _parts,
          ...content
        } = entry.content;
        return { ...entry, content };
      }
      default:
        return entry;
    }
  });
}

/** The root conversation each snapshot file of a mention came from; a file of nothing else is not in the map. */
export function mentionedRootsByFile(
  entries: readonly ExportEntry[],
): Map<string, string> {
  return new Map(
    entries.flatMap((entry) =>
      entry.kind === 'task' || entry.kind === 'user_message'
        ? entry.content.mentions.flatMap((mention): [string, string][] => {
            const rootId = mentionedRootOf(mention);
            return mention.fileId === null || rootId === null
              ? []
              : [[mention.fileId, rootId]];
          })
        : [],
    ),
  );
}

/**
 * The title of an imported conversation (history-organisation DC-16): the source's title, a space and the mark the
 * web sends in the user's language, cut at the title limit; an untitled source stays untitled.
 */
export function importedTitle(
  sourceTitle: string | null,
  mark: string,
): string {
  if (sourceTitle === null || sourceTitle === '') return '';
  return `${sourceTitle} ${mark}`.slice(0, THREAD_TITLE_MAX_LENGTH);
}

/** A uuid wherever it stands in a text: the shape of a file id. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * The value with every old file id replaced by its new one (KD-6, DC-12): a file id is a uuid, unique, so its every
 * occurrence — an attachment, a call's arguments, a saved file, a compaction's file list, a full result — is a
 * reference to that file. One pass over the text, each uuid looked up in the map: the time grows with the text, not
 * with the number of files.
 */
export function withNewFileIds<T>(
  value: T,
  ids: ReadonlyMap<string, string>,
): T {
  if (ids.size === 0) return value;
  return JSON.parse(
    JSON.stringify(value).replaceAll(UUID, (id) => ids.get(id) ?? id),
  ) as T;
}

/**
 * The entries with the document of each subagent's report pointing at its new row (KD-6, DC-12): a document id is a
 * number, which a text may hold for another reason, so only the report's document field is rewritten. A document the
 * file does not hold keeps its id.
 */
export function withNewReportDocuments(
  entries: readonly ExportEntry[],
  ids: ReadonlyMap<number, number>,
): ExportEntry[] {
  return entries.map((entry) => {
    if (entry.kind !== 'child_report' || entry.content.document === null)
      return entry;
    const { document } = entry.content;
    return {
      ...entry,
      content: {
        ...entry.content,
        document: { ...document, id: ids.get(document.id) ?? document.id },
      },
    };
  });
}
