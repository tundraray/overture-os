import {
  NOTEPAD_APPEND_TOOL,
  parseDocumentLine,
  type HistoryEntry,
} from '@overture-os/contracts';
import { parsePartialJsonObject } from 'assistant-stream/utils';
import type { Draft } from './draft';
import { stringField } from './tool-progress';

export type SavedDocumentCard = {
  documentId: number;
  title: string;
  inherited: boolean;
};
export type NewDocumentCard = { documentId: null; title: string; text: string };
export type DocumentCardData = SavedDocumentCard | NewDocumentCard;

/** The chat agent's call to create a document, while its arguments arrive and after it names the saved result. */
export function createdDocumentCard(
  args: unknown,
  artifact: unknown,
  result: unknown,
  inherited: boolean,
): DocumentCardData | null {
  if (
    typeof artifact !== 'object' ||
    artifact === null ||
    !('outcome' in artifact)
  )
    return null;
  if (artifact.outcome === null) {
    const title = stringField(args, 'title');
    const text = stringField(args, 'text');
    return title && text ? { documentId: null, title, text } : null;
  }
  if (
    !('server' in artifact) ||
    artifact.server !== null ||
    artifact.outcome !== 'success' ||
    typeof result !== 'string'
  )
    return null;
  const named = parseDocumentLine(result);
  return named === null
    ? null
    : { documentId: named.id, title: named.title, inherited };
}
export function draftDocumentCard(args: string, artifact: unknown) {
  return createdDocumentCard(
    parsePartialJsonObject(args),
    artifact,
    undefined,
    false,
  );
}
/** The partial text of a live append, only when both the document number and its text have arrived. */
export function arrivingTextOf(
  draft: Draft | null,
  documentId: number,
): string | null {
  for (const call of draft?.calls ?? []) {
    if (call.tool !== NOTEPAD_APPEND_TOOL) continue;
    const args = parsePartialJsonObject(call.args);
    const text = stringField(args, 'text');
    if (text && args?.['document'] === documentId) return text;
  }
  return null;
}
export function reportDocumentOf(
  entry: Extract<HistoryEntry, { kind: 'child_report' }>,
  inheritedThrough: number,
): SavedDocumentCard | null {
  const { document } = entry.content;
  return document === null
    ? null
    : {
        documentId: document.id,
        title: document.title,
        inherited: entry.seq <= inheritedThrough,
      };
}
