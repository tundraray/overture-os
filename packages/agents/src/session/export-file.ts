import { z } from 'zod';

import {
  FileSummarySchema,
  HistoryEntryKindSchema,
  MAX_FILE_MB_MAX,
  MEGABYTE,
} from '@overture-os/contracts';

import {
  callIdOf,
  HistoryContentSchemas,
  type AnswerCall,
  type HistoryEntry,
} from './history-entries';

/** The mark of an export file; a file without it is not one (history-organisation DD «Файл выгрузки»). */
export const EXPORT_FORMAT = 'overture-os.conversation';

/** The kinds a file holds: a platform message is the owner's private state and never enters or leaves with a file. */
const ExportedKindSchema = HistoryEntryKindSchema.exclude(['platform_message']);
type ExportedKind = z.infer<typeof ExportedKindSchema>;

/**
 * An entry of the root of one kind in its stored form: the content checked by the schema of its kind. The call an
 * entry is about is not a field: the import derives it from the content as an append does.
 */
const entryOf = <K extends ExportedKind>(kind: K) =>
  z.strictObject({
    seq: z.number().int().positive(),
    kind: z.literal(kind),
    content: HistoryContentSchemas[kind],
    createdAt: z.iso.datetime(),
  });

type EntrySchema = {
  [K in ExportedKind]: ReturnType<typeof entryOf<K>>;
}[ExportedKind];

// One schema per kind, built from the kind's own content schema; TypeScript cannot keep the pairs through `map`.
const ExportEntrySchema = z.discriminatedUnion(
  'kind',
  ExportedKindSchema.options.map(entryOf) as [EntrySchema, ...EntrySchema[]],
);

export const hasRepeats = (keys: readonly string[]): boolean =>
  new Set(keys).size !== keys.length;

/**
 * The export file of a conversation (history-organisation KD-5, DD «Файл выгрузки»): the root's entries by `seq` in
 * their stored form, the full results of its calls, the documents and the files of the tree with their bytes in
 * base64. The export builds it and the import parses it; the field order is the order of the file.
 */
export const ExportFileSchema = z
  .strictObject({
    format: z.literal(EXPORT_FORMAT),
    title: z.string().nullable(),
    entries: z.array(ExportEntrySchema).min(1),
    toolResults: z.array(
      z.strictObject({ callId: z.string(), value: z.json(), text: z.string() }),
    ),
    documents: z.array(
      z.strictObject({
        id: z.number().int().positive(),
        title: z.string(),
        description: z.string(),
        text: z.string(),
        report: z.boolean(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
      }),
    ),
    files: z.array(
      z.strictObject({
        ...FileSummarySchema.shape,
        savedByAgent: z.boolean(),
        createdAt: z.iso.datetime(),
        data: z.base64(),
      }),
    ),
  })
  .superRefine(({ entries, toolResults }, ctx) => {
    const [first] = entries;
    if (first !== undefined && (first.kind !== 'task' || first.seq !== 1))
      ctx.addIssue({
        code: 'custom',
        message: 'the first entry is not task 1',
      });
    if (
      entries.some((entry, at) => at > 0 && entry.seq <= entries[at - 1]!.seq)
    )
      ctx.addIssue({ code: 'custom', message: 'entry numbers do not grow' });
    // A call has at most one record of each kind and one full result (`messages_call_once_idx`).
    const callRecords = entries.flatMap((entry) => {
      const callId = callIdOf(entry.content);
      return callId === null ? [] : [`${entry.kind} ${callId}`];
    });
    if (hasRepeats(callRecords))
      ctx.addIssue({ code: 'custom', message: 'a call record repeats' });
    if (hasRepeats(toolResults.map((result) => result.callId)))
      ctx.addIssue({ code: 'custom', message: 'a full result repeats' });
  });
export type ExportFile = z.infer<typeof ExportFileSchema>;

export type ExportEntry = ExportFile['entries'][number];

const withoutComputer = <Call extends AnswerCall>({
  installationId: _installationId,
  ...call
}: Call) => call;

/** The entry without the computers its calls went to. */
export function withoutCallComputers(entry: ExportEntry): ExportEntry {
  switch (entry.kind) {
    case 'model_answer':
      return {
        ...entry,
        content: {
          ...entry.content,
          toolCalls: entry.content.toolCalls.map(withoutComputer),
        },
      };
    case 'action_call':
      return {
        ...entry,
        content: {
          ...entry.content,
          call: withoutComputer(entry.content.call),
        },
      };
    default:
      return entry;
  }
}

/**
 * The entries as the file holds them: without platform messages, the others under their own numbers, a message without
 * its context, and no entry with a computer of the user.
 */
export function exportedEntries(
  entries: readonly HistoryEntry[],
): ExportEntry[] {
  return entries.flatMap((entry): ExportEntry[] => {
    if (entry.kind === 'platform_message') return [];
    const createdAt = entry.createdAt.toISOString();
    return entry.kind === 'task' || entry.kind === 'user_message'
      ? [
          {
            ...entry,
            createdAt,
            content: { ...entry.content, context: null, installationId: null },
          },
        ]
      : [withoutCallComputers({ ...entry, createdAt })];
  });
}

/** The limit of an export file in bytes: the largest body the web's rewrite passes to the API (KD-5). */
const EXPORT_LIMIT_BYTES = MAX_FILE_MB_MAX * MEGABYTE;

/** The length of `size` bytes in base64: four characters per started group of three. */
const base64Length = (size: number): number => Math.ceil(size / 3) * 4;

/**
 * Whether files of these sizes, in base64, alone make the export file larger than its limit (DC-10): checked before
 * any byte is read.
 */
export function filesExceedExportLimit(sizes: readonly number[]): boolean {
  const total = sizes.reduce((sum, size) => sum + base64Length(size), 0);
  return total > EXPORT_LIMIT_BYTES;
}
