import { THREAD_TITLE_MAX_LENGTH } from '@overture-os/contracts';
import { FileNameSchema } from '../files/file-rules';
import { type ExportFile, ExportFileSchema } from './export-file';

type ExportEntry = ExportFile['entries'][number];

/** Why a text is not an export file, for the log; the employee gets one answer, IMPORT_INVALID. */
export type ImportInvalidReason = 'not_json' | 'not_export_file' | 'file_name';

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
  const parsed = ExportFileSchema.safeParse(json);
  if (!parsed.success) return { kind: 'invalid', reason: 'not_export_file' };
  const files = [];
  for (const file of parsed.data.files) {
    const name = FileNameSchema.safeParse(file.name);
    if (!name.success) return { kind: 'invalid', reason: 'file_name' };
    files.push({ ...file, name: name.data });
  }
  return { kind: 'file', file: { ...parsed.data, files } };
}

/**
 * The title of an imported conversation (history-organisation DC-16): the source's title, a space and the mark the
 * web sends in the employee's language, cut at the title limit; an untitled source stays untitled.
 */
export function importedTitle(
  sourceTitle: string | null,
  mark: string,
): string {
  if (sourceTitle === null || sourceTitle === '') return '';
  return `${sourceTitle} ${mark}`.slice(0, THREAD_TITLE_MAX_LENGTH);
}

/**
 * The value with every old file id replaced by its new one (KD-6, DC-12): a file id is a uuid, unique, so its every
 * occurrence — an attachment, a call's arguments, a saved file, a compaction's file list, a full result — is a
 * reference to that file.
 */
export function withNewFileIds<T>(
  value: T,
  ids: ReadonlyMap<string, string>,
): T {
  if (ids.size === 0) return value;
  const oldIds = new RegExp([...ids.keys()].join('|'), 'g');
  return JSON.parse(
    JSON.stringify(value).replace(oldIds, (id) => ids.get(id) ?? id),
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
