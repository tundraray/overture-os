'use client';

import { useState, type ReactNode, type RefObject } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  DOCUMENT_MAX_CHARS,
  ThreadsErrorCodeSchema,
  type Document,
} from '@overture-os/contracts';
import { InstructionField } from '@/components/instruction-field';
import type { EditDraft } from '@/features/shell/edit-drafts';
import { useShellServices } from '@/features/shell/shell-actions';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';

const SAVE_EVENT = '[web-feed] document save';

/**
 * The view «Edit» of a document tab (document-coediting DE-02, DE-04; design-web.md Flow 1): the draft in the field,
 * the line when the saved text changed under the edit, and the save with the version the employee acts from (KD-4).
 * The live read never touches the draft's text (Invariant 3).
 */
export function DocumentEditor({
  threadId,
  document,
  draftKey,
  draft,
  fieldRef,
  preview,
  onSaved,
  onConflict,
  onCancel,
}: {
  threadId: string;
  /** The document as last read. */
  document: Document;
  draftKey: string;
  draft: EditDraft;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** The draft's text drawn as the tab draws the saved one. */
  preview: ReactNode;
  /** The save's answer; the draft is already gone. */
  onSaved: (answer: Document) => void;
  /** 409: the saved text changed; the tab reads the document again. */
  onConflict: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('agents.documents');
  const format = useFormatter();
  const { apiClient, editDrafts } = useShellServices();
  const [saving, setSaving] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  const changedUnder =
    document.version === draft.baseVersion
      ? null
      : {
          who: document.writer ?? t('you'),
          at: format.dateTime(new Date(document.updatedAt), 'dayTime'),
          text: document.text,
        };

  async function put(expectedVersion: number): Promise<void> {
    if (saving) return;
    const fields = {
      threadId,
      documentId: document.id,
      expectedVersion,
      // The log names the save and the length, never the text (NFR-01).
      length: draft.text.length,
    };
    setSaving(true);
    setError(null);
    try {
      const answer = await apiClient.saveThreadDocument(threadId, document.id, {
        text: draft.text,
        expectedVersion,
      });
      logger.info(SAVE_EVENT, { ...fields, version: answer.version });
      editDrafts.remove(draftKey);
      onSaved(answer);
    } catch (cause) {
      if (isApiRequestError(cause))
        logger.warn(`${SAVE_EVENT}: refused`, {
          ...fields,
          ...describeApiError(cause),
        });
      else logger.error(`${SAVE_EVENT}: failed`, { ...fields, error: cause });
      if (
        isApiRequestError(cause) &&
        cause.code === ThreadsErrorCodeSchema.enum.DOCUMENT_VERSION_CONFLICT
      ) {
        setChoosing(true);
        onConflict();
      } else setError(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <InstructionField
      variant="document"
      limit={DOCUMENT_MAX_CHARS}
      text={draft.text}
      cursor={draft.cursor}
      mode={draft.mode}
      onChange={(change) => editDrafts.update(draftKey, change)}
      preview={preview}
      changed={draft.text !== draft.baseText}
      changedUnder={changedUnder}
      choosing={choosing}
      saving={saving}
      error={error}
      fieldRef={fieldRef}
      // Changed under the edit: the choice first, no request (Flow 1).
      onSave={() =>
        changedUnder === null ? void put(draft.baseVersion) : setChoosing(true)
      }
      // The current version at the press, so a second change under the open choice is saved over too (DC-14).
      onKeepMine={() => void put(document.version)}
      onTakeCurrent={() => {
        editDrafts.takeCurrent(draftKey, {
          text: document.text,
          version: document.version,
        });
        setChoosing(false);
        setError(null);
      }}
      onCancel={onCancel}
    />
  );
}
