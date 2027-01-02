import {
  activityPath,
  threadPath,
  type FileSummary,
  type Mention,
} from '@overture-os/contracts';

import { envelope, escapeData, MODEL_AUTHOR } from '../../../model';
import type {
  HistoryEntry,
  StateSection,
  UserMessageEntry,
} from '../../../session';

/**
 * A snapshot a message carries: the line naming it, then its text in the data envelope or the name of the file holding
 * it. The file name is escaped like envelope data: another person or a model may have written it.
 */
function snapshotText(
  {
    named,
    what,
    source,
  }: {
    /** What the snapshot is of, its title already escaped. */
    readonly named: string;
    /** Which of its texts the snapshot holds. */
    readonly what: string;
    readonly source: string;
  },
  snapshot: { readonly text: string | null; readonly fileId: string | null },
  files: readonly FileSummary[],
): string {
  if (snapshot.text !== null) {
    return `[${named}; ${what}:]\n${envelope(source, MODEL_AUTHOR, snapshot.text)}`;
  }

  const file = files.find((candidate) => candidate.id === snapshot.fileId);
  return `[${named}; ${what} is the file "${escapeData(file?.name ?? '')}" (id ${snapshot.fileId ?? ''}): read it with read_file before answering]`;
}

/** What the model reads of a message's mention: its kind, title, the address of a conversation and the snapshot, or that it is unavailable. */
export function mentionText(
  mention: Mention,
  files: readonly FileSummary[],
): string {
  if (mention.title === null) {
    return `[The user mentioned a ${mention.kind} that is unavailable to them: nothing of it is known]`;
  }

  const address =
    mention.kind === 'conversation' && mention.id !== null
      ? ` (${threadPath(mention.id)})`
      : '';

  return snapshotText(
    {
      named: `The user mentioned the ${mention.kind} "${escapeData(mention.title)}"${address}`,
      what: 'its text when the message was sent',
      source: `mentioned ${mention.kind} "${mention.title}"`,
    },
    mention,
    files,
  );
}

/**
 * What the model reads of what the user had open when he sent the message: the text of the document's version, the
 * summary of the file without its content, or the title and address of the activity; `null` — he had only the conversation open.
 */
export function openMaterialText({
  context,
  files,
}: Pick<UserMessageEntry['content'], 'context' | 'files'>): string | null {
  if (context === null) return null;

  const { screen } = context;

  switch (screen.kind) {
    case 'thread':
      return null;
    case 'document':
      return snapshotText(
        {
          named: `The user had the document "${escapeData(screen.title)}" (id ${screen.documentId}) open in version ${screen.version} when sending this`,
          what: 'the text of that version',
          source: `open document "${screen.title}"`,
        },
        screen,
        files,
      );
    case 'file': {
      const { id, name, kind, size } = screen.file;
      return `[The user had the file "${escapeData(name)}" (id ${id}, ${kind}, ${size} bytes) open when sending this; its content is not here, and read_file reads it only when it is among your files]`;
    }
    case 'activity': {
      const path = activityPath(context.threadId, screen.activityId);
      return `[The user had your activity "${escapeData(screen.title)}" (${path}) open when sending this; it is a hint, and the message may be about something else]`;
    }
  }
}

const HIDDEN_MATERIAL_HEADING =
  'What the user had open when sending their latest message, which the summary of the earlier history now covers:';

/**
 * The open material of the last written message as a section of the state, once a compaction covers that message: the
 * material holds until the user's next message. No section while the model still reads the message itself.
 */
export function hiddenMaterialSection(
  written: UserMessageEntry | null,
  entries: readonly HistoryEntry[],
): StateSection[] {
  if (written === null || entries.some((entry) => entry.seq === written.seq)) {
    return [];
  }

  const text = openMaterialText(written.content);
  return text === null
    ? []
    : [{ key: 'open', text: `${HIDDEN_MATERIAL_HEADING}\n${text}` }];
}
