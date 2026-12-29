import type { ConversationFiles, SnapshotOf } from '@overture-os/agents';
import type { FileSummary, MentionKind } from '@overture-os/contracts';

import { snapshotFileName, snapshotPlacement } from './mention-rules';

/**
 * Writes a snapshot too long for a history entry as the owner's conversation file and returns it; `undefined` — the
 * text is short and stays in the entry.
 */
export async function storedSnapshot(
  files: Pick<ConversationFiles, 'upload'>,
  {
    ownerId,
    kind,
    title,
    text,
    maxFileBytes,
    snapshotOf,
  }: {
    readonly ownerId: string;
    readonly kind: MentionKind;
    readonly title: string;
    readonly text: string;
    readonly maxFileBytes: number;
    readonly snapshotOf: SnapshotOf;
  },
): Promise<FileSummary | undefined> {
  const placement = snapshotPlacement(text, maxFileBytes);
  return placement.kind === 'inline'
    ? undefined
    : files.upload({
        ownerId,
        name: snapshotFileName(title, kind),
        bytes: placement.bytes,
        declaredType: 'text/plain',
        snapshotOf,
      });
}
