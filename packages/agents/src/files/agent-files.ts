import type { FileSummary, ThreadFile } from '@overture-os/contracts';

import type { HistoryEntry } from '../session/history-entries';

/** What the rule reads: the agent's own entries and, for a fork subagent, its parent's entries and its fork point. */
export interface AgentFilesInput {
  readonly own: readonly HistoryEntry[];
  /** The parent's entries of a fork subagent and the last one it inherited; `null` for any other agent. */
  readonly parent: {
    readonly entries: readonly HistoryEntry[];
    readonly throughSeq: number;
  } | null;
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
export function agentFiles({ own, parent }: AgentFilesInput): FileSummary[] {
  const inherited =
    parent === null
      ? []
      : parent.entries.filter((entry) => entry.seq <= parent.throughSeq);
  const byId = new Map<string, FileSummary>();
  for (const entry of [...inherited, ...own]) {
    for (const file of filesOf(entry)) {
      if (!byId.has(file.id)) byId.set(file.id, file);
    }
  }
  return [...byId.values()];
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
            `- ${file.id} "${file.name}", ${file.kind}, ${file.size} bytes, added by ${addedByText(file.addedBy)}`,
        ),
      ].join('\n');
}
