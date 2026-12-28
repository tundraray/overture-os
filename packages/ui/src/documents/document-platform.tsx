'use client';
import {
  createContext,
  useContext,
  useEffect,
  type ComponentType,
  type ReactNode,
} from 'react';
import { type DocumentApi } from '@overture-os/client';
import type { TranslationValues } from 'use-intl';
import {
  useResource as useSharedResource,
  type ReadErrors,
  type Resource,
} from '../use-resource';
import type { BlockEditor } from './block-editor/block-editor';
import type { BLOCK_KIND_NAMES } from './block-editor/block-kinds';
import type { LeaveGuard } from './leave-guard';
import type { EditDrafts } from './edit-drafts';

export type DocumentLogger = Pick<Console, 'warn' | 'info' | 'error'>;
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
  logger: DocumentLogger;
  readErrors: ReadErrors;
  leave: () => void;
  leaveLabel?: string;
  toasterId?: string;
  useCommentsUI: (options: CommentOptions) => DocumentComments | null;
  useReload: (threadId: string | null, reload: () => void) => void;
  /** Tells that the live stream opened, also after a lost connection; the function stays the same between renders. */
  onReady: (listener: () => void) => () => void;
  useCopy: () => {
    isCopied: boolean;
    copyToClipboard: (text: string) => Promise<void>;
  };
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
export const DocumentContext = createContext<DocumentPlatform | null>(null);
export function useDocumentPlatform() {
  const platform = useContext(DocumentContext);
  if (!platform) throw new Error('A document needs its platform services.');
  return platform;
}
export function useDocumentResource<T>(
  load: () => Promise<T>,
  key: string,
  label: string,
) {
  return useSharedResource(load, key, label, useDocumentPlatform().readErrors);
}
/**
 * Reads again on the changes of the conversation `threadId`. A failed read that follows no conversation is repeated
 * once the live stream opens, unless what it read is gone.
 */
export function useReloadOnChange(
  threadId: string | null,
  { status, error, reload }: Resource<unknown>,
) {
  const {
    useReload,
    onReady,
    readErrors: { isNotFound },
  } = useDocumentPlatform();
  const liveThreadId = status === 'error' ? null : threadId;
  useReload(liveThreadId, reload);
  const retried =
    liveThreadId === null && error !== undefined && !isNotFound(error);
  useEffect(() => {
    if (retried) return onReady(reload);
  }, [retried, onReady, reload]);
}
export function DocumentMarkdown({ text }: { text: string }) {
  const { Markdown } = useDocumentMarkup();
  return <Markdown text={text} />;
}
export function CodeBlockHeader(props: {
  language: string | undefined;
  readCode: () => string | undefined;
}) {
  const { CodeHeader } = useDocumentMarkup();
  return <CodeHeader {...props} />;
}
export type TextComments = {
  comments: DocumentComments | null;
  openList: (() => void) | null;
};
export function CommentedText({
  comments,
  openList,
  ...props
}: TextComments & CommentTextProps) {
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
