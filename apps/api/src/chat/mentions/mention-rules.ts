import type { AgentHistoryEntry } from '@overture-os/agents';
import {
  DocumentRefSchema,
  MENTION_INLINE_MAX_CHARS,
  type Mention,
  type MentionKind,
  type MentionRef,
} from '@overture-os/contracts';

/** The last line of a snapshot file cut at the file limit (composer-context DC-2). */
export const SNAPSHOT_CUT_LINE =
  '[The text is cut here: it was longer than the file size limit]';

/** The longest file name `FileNameSchema` takes. */
const FILE_NAME_MAX_CHARS = 255;
const SNAPSHOT_FILE_EXTENSION = '.txt';

/**
 * Where a snapshot goes (composer-context KD-1, DC-1, DC-2): one of at most `MENTION_INLINE_MAX_CHARS` characters
 * stays in the entry; a longer one is a file of at most `maxFileBytes` UTF-8 bytes — cut on a character's edge and
 * ended by `SNAPSHOT_CUT_LINE` when the whole text does not fit.
 */
export function snapshotPlacement(
  text: string,
  maxFileBytes: number,
):
  | { readonly kind: 'inline' }
  | { readonly kind: 'file'; readonly bytes: Buffer } {
  if (text.length <= MENTION_INLINE_MAX_CHARS) return { kind: 'inline' };
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.byteLength <= maxFileBytes) return { kind: 'file', bytes };
  const ending = Buffer.from(`\n${SNAPSHOT_CUT_LINE}`, 'utf8');
  let end = Math.max(0, maxFileBytes - ending.byteLength);
  // A continuation byte (10xxxxxx) at the cut means a character starts before it and would be split.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return {
    kind: 'file',
    bytes: Buffer.concat([bytes.subarray(0, end), ending]),
  };
}

/**
 * The name of a snapshot's file (UXRD MC-5): «{title}.txt»; the kind's English name for an empty title, a long title
 * cut so the name fits `FileNameSchema`.
 */
export function snapshotFileName(title: string, kind: MentionKind): string {
  const base = title.trim() === '' ? kind : title.trim();
  const room = FILE_NAME_MAX_CHARS - SNAPSHOT_FILE_EXTENSION.length;
  return `${Array.from(base).slice(0, room).join('')}${SNAPSHOT_FILE_EXTENSION}`;
}

/**
 * The snapshot of a conversation (composer-context AC-01.2): the employee's messages and the main agent's answers
 * in order, each under its author; tool calls and results, cards, notices and subagents' reports are left out, and
 * so is a message or an answer without text.
 */
export function conversationSnapshot(
  entries: readonly AgentHistoryEntry[],
): string {
  return entries
    .flatMap((entry) => {
      if (entry.kind === 'task' || entry.kind === 'user_message')
        return entry.content.text === ''
          ? []
          : [`Employee: ${entry.content.text}`];
      if (entry.kind === 'model_answer')
        return entry.content.text === ''
          ? []
          : [`Agent: ${entry.content.text}`];
      return [];
    })
    .join('\n\n');
}

/**
 * The number of a document from its string form, as the document route takes it, or `undefined`: the round trip
 * rejects forms `Number()` accepts (" 12", "1e3", "012"), so a bad one never reaches Postgres.
 */
export function documentNumber(documentId: string): number | undefined {
  const id = Number(documentId);
  return String(id) === documentId &&
    DocumentRefSchema.shape.id.safeParse(id).success
    ? id
    : undefined;
}

/** The reference of a mention, without its snapshot. */
export function mentionRef(mention: Mention): MentionRef {
  return mention.kind === 'document'
    ? { kind: mention.kind, id: mention.id, threadId: mention.threadId }
    : { kind: mention.kind, id: mention.id };
}
