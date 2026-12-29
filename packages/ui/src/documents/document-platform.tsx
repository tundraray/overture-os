'use client';
import {
  createContext,
  useContext,
  type ComponentType,
  type ReactNode,
} from 'react';
import { type DocumentApi } from '@overture-os/client';
import type { TranslationValues } from 'use-intl';
import { useAppPlatform } from '../app-platform';
import { useReloadOnReconnect } from '../lib/shell/use-reload-on-reconnect';
import { useReloadOnThreadChange } from '../session-task-list';
import {
  useResource as useSharedResource,
  type ReadErrors,
  type Resource,
} from '../use-resource';
import type { BlockEditor } from './block-editor/block-editor';
import type { BLOCK_KIND_NAMES } from './block-editor/block-kinds';
import type { LeaveGuard } from './leave-guard';
import type { EditDrafts } from './edit-drafts';

type MessageKey =
  | 'announce.copied'
  | 'announce.proposalArrived'
  | 'announce.saved'
  | 'announce.versionRestored'
  | 'announce.changesAccepted'
  | 'announce.changesRejected'
  | 'agents.documents.editor.blocks.moved'
  | 'agents.documents.editor.blocks.deleted';
export type DocumentAnnounce = (
  key: MessageKey,
  values?: Record<
    string,
    | TranslationValues[string]
    | { message: (typeof BLOCK_KIND_NAMES)[keyof typeof BLOCK_KIND_NAMES] }
  >,
) => void;
export type CommentTextProps = {
  editor: BlockEditor;
  textVersion: number | string;
  blocked: string | null;
  children: ReactNode;
};
export type DocumentComments = {
  count: number;
  wrapText: (
    props: CommentTextProps,
    openList: (() => void) | null,
  ) => ReactNode;
  list: (
    handTo: string | null,
    onQuote: () => void,
    onCancel: () => void,
  ) => ReactNode;
};
export type CommentOptions = {
  documentId: number;
  enabled: boolean;
  liveThreadId: string | null;
  updatedAt: string | undefined;
  onTextChanged: () => void;
};
export type DocumentPlatform = {
  apiClient: DocumentApi;
  editDrafts: EditDrafts;
  leaveGuard: LeaveGuard;
  announcer: { getState(): { announce: DocumentAnnounce } };
  readErrors: ReadErrors;
  useCommentsUI: (options: CommentOptions) => DocumentComments | null;
};

export type DocumentMarkup = {
  Markdown: ComponentType<{ text: string }>;
  CodeHeader: ComponentType<{
    language: string | undefined;
    readCode: () => string | undefined;
  }>;
};
export const DocumentMarkupContext = createContext<DocumentMarkup | null>(null);
function useDocumentMarkup() {
  const markup = useContext(DocumentMarkupContext);
  if (!markup) throw new Error('A document needs its Markdown renderer.');
  return markup;
}
export const useDocumentPlatform = (): DocumentPlatform =>
  useAppPlatform().document;
export function useDocumentResource<T>(
  load: () => Promise<T>,
  key: string,
  label: string,
) {
  return useSharedResource(load, key, label, useDocumentPlatform().readErrors);
}
/**
 * Reads again on the changes of the conversation `threadId`, and on every opening of the live stream without one,
 * unless what it read is gone.
 */
export function useReloadDocument(
  threadId: string | null,
  { status, error, reload }: Resource<unknown>,
) {
  const {
    readErrors: { isNotFound },
  } = useDocumentPlatform();
  const liveThreadId = status === 'error' ? null : threadId;
  useReloadOnThreadChange(liveThreadId, reload);
  useReloadOnReconnect(
    { reload },
    { enabled: liveThreadId === null && !isNotFound(error) },
  );
}
/** Repeats a failed read once the live stream opens, unless what it read is gone. */
export function useRetryRead({ error, reload }: Resource<unknown>) {
  const {
    readErrors: { isNotFound },
  } = useDocumentPlatform();
  useReloadOnReconnect(
    { reload },
    { enabled: error !== undefined && !isNotFound(error) },
  );
}
/** A document's text drawn by the app's Markdown. */
export function DocumentText({ text }: { text: string }) {
  const { Markdown } = useDocumentMarkup();
  return <Markdown text={text} />;
}
/** The header of a code block in a document, as the app's Markdown draws it. */
export function DocumentCodeHeader(props: {
  language: string | undefined;
  readCode: () => string | undefined;
}) {
  const { CodeHeader } = useDocumentMarkup();
  return <CodeHeader {...props} />;
}
export type DocumentTextComments = {
  comments: DocumentComments | null;
  openList: (() => void) | null;
};
/** A document's text with its comments, where it takes any. */
export function DocumentCommentedText({
  comments,
  openList,
  ...props
}: DocumentTextComments & CommentTextProps) {
  return comments ? comments.wrapText(props, openList) : props.children;
}
export function isDocumentRequestError(
  cause: unknown,
): cause is { code?: string; status?: number; kind?: string } {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    ('code' in cause || 'kind' in cause)
  );
}
export function describeDocumentError(error: {
  code?: string;
  status?: number;
  kind?: string;
}) {
  return { code: error.code, status: error.status, kind: error.kind };
}
