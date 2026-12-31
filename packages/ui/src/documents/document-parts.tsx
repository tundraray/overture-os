'use client';

import { isNotFound, type Resource } from '../lib';
import {
  useReloadOnReconnect,
  useReloadOnThreadChange,
  useShellServices,
  type CommentTextProps,
  type DocumentComments,
} from '../lib/shell';

/**
 * Reads again on the changes of the conversation `threadId`, and on every opening of the live stream without one,
 * unless what it read is gone.
 */
export function useReloadDocument(
  threadId: string | null,
  { status, error, reload }: Resource<unknown>,
) {
  const liveThreadId = status === 'error' ? null : threadId;
  useReloadOnThreadChange(liveThreadId, reload);

  useReloadOnReconnect(
    { reload },
    { enabled: liveThreadId === null && !isNotFound(error) },
  );
}

/** Repeats a failed read once the live stream opens, unless what it read is gone. */
export function useRetryRead({ error, reload }: Resource<unknown>) {
  useReloadOnReconnect(
    { reload },
    { enabled: error !== undefined && !isNotFound(error) },
  );
}

/** A document's text drawn by the app's Markdown. */
export function DocumentText({ text }: { text: string }) {
  const { Markdown } = useShellServices().slots.document;
  return <Markdown text={text} />;
}

/** The header of a code block in a document, as the app's Markdown draws it. */
export function DocumentCodeHeader(props: {
  language: string | undefined;
  readCode: () => string | undefined;
}) {
  const { CodeHeader } = useShellServices().slots.document;
  return <CodeHeader {...props} />;
}

export type DocumentTextComments = {
  comments: DocumentComments;
  openList: (() => void) | null;
};

/** A document's text with its comments. */
export function DocumentCommentedText({
  comments,
  openList,
  ...props
}: DocumentTextComments & CommentTextProps) {
  return comments.wrapText(props, openList);
}
