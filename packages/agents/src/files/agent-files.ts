import type { FileSummary, ThreadFile } from '@overture-os/contracts';

import type { HistoryEntry } from '../session/history-entries';

/** The answer to an id the agent does not see: another's, a missing and an unreferenced id alike (KD-2). */
export const FILE_NOT_FOUND = 'file not found';
/** The answer to a file whose text cannot be read: an image, a PDF or another binary file. */
export const FILE_NOT_TEXT = 'file is not text';

/** What the rule reads: the agent's own entries and, for a fork subagent, its parent's entries through its fork point. */
export interface AgentFilesInput {
  readonly own: readonly HistoryEntry[];
  /** The parent's entries a fork subagent inherited, through its fork point; empty for any other agent. */
  readonly inherited: readonly HistoryEntry[];
}

/** The files one entry refers to: the attachments of `task` and `user_message`, the saved file of `tool_result`. */
function filesOf(entry: HistoryEntry): readonly FileSummary[] {
  switch (entry.kind) {
    case 'task':
    case 'user_message':
      return entry.content.files;
    case 'tool_result':
      return entry.content.file === null ? [] : [entry.content.file];
    default:
      return [];
  }
}

/**
 * The agent's files (conversation-files KD-2, Invariant 2): the files its history refers to, each once, in the order
 * they came — the parent's through the fork point first for a fork subagent (DC-9), then its own.
 */
export function agentFiles({ own, inherited }: AgentFilesInput): FileSummary[] {
  const byId = new Map<string, FileSummary>();
  for (const entry of [...inherited, ...own]) {
    for (const file of filesOf(entry)) {
      if (!byId.has(file.id)) byId.set(file.id, file);
    }
  }
  return [...byId.values()];
}

/**
 * The summaries of the files a call names, in its order and each once, when the caller sees every one (KD-6, DC-11);
 * `undefined` when any id is not among `visible` — another's, a missing and an unreferenced id read alike.
 */
export function givenFiles(
  visible: readonly FileSummary[],
  ids: readonly string[],
): FileSummary[] | undefined {
  const byId = new Map(visible.map((file) => [file.id, file]));
  const given = new Map<string, FileSummary>();
  for (const id of ids) {
    const file = byId.get(id);
    if (file === undefined) return undefined;
    given.set(id, file);
  }
  return [...given.values()];
}

/** Who added a file, as the model reads it. */
function addedByText(addedBy: ThreadFile['addedBy']): string {
  if (addedBy === null) return 'the employee';
  return addedBy.chat ? 'the chat' : `agent "${addedBy.name}"`;
}

/**
 * The agent's files after a compaction's summary (KD-5, AC-03.3, DC-8): id, name, kind, size and who added each;
 * `null` without files. The code appends it, so the summary cannot lose a file.
 */
export function summaryFileList(files: readonly ThreadFile[]): string | null {
  return files.length === 0
    ? null
    : [
        'Your files (read a text file with read_file), newest first:',
        ...files.map(
          (file) =>
            `- ${file.id} ${JSON.stringify(file.name)}, ${file.kind}, ${file.size} bytes, added by ${addedByText(file.addedBy)}`,
        ),
      ].join('\n');
}
