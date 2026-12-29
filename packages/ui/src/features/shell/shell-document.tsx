'use client';

import { spacePath } from '@overture-os/client';
import type { AppPlatform } from '../../app-platform';
import type {
  CommentOptions,
  DocumentComments,
  DocumentMarkup,
  DocumentPlatform,
} from '../../documents/document-platform';
import type { ShellServices } from '../../lib/shell/shell-services';
import { createReadErrors } from '../../read-errors';
import { CommentedText } from '../chat/comments/commented-text';
import { CommentsList } from '../chat/comments/comments-list';
import { useComments } from '../chat/comments/use-comments';
import { DocumentMarkdown } from '../chat/content/document-markdown';
import { CodeBlockHeader } from '../chat/content/markdown-text';

function useCommentsUI(options: CommentOptions): DocumentComments {
  const comments = useComments(options);
  return {
    count: comments.openCount,
    wrapText: (props, openList) => (
      <CommentedText {...props} comments={comments} openList={openList} />
    ),
    list: (handTo, onQuote, onCancel) => (
      <CommentsList
        comments={comments}
        handTo={handTo}
        onQuote={(id, focus) => {
          comments.setGoTo({ id, focus });
          onQuote();
        }}
        onCancelNew={() => {
          comments.cancelNew();
          onCancel();
        }}
      />
    ),
  };
}

export const DOCUMENT_MARKUP: DocumentMarkup = {
  Markdown: DocumentMarkdown,
  CodeHeader: CodeBlockHeader,
};

/** What an open document takes from the shell; leaving its page leads to "Space". */
export const shellDocument = (
  { apiClient, announcer, editDrafts, leaveGuard }: ShellServices,
  { navigate, logger }: Pick<AppPlatform, 'navigate' | 'logger'>,
): DocumentPlatform => ({
  apiClient,
  announcer,
  editDrafts,
  leaveGuard,
  readErrors: createReadErrors(logger),
  leave: () => navigate(spacePath()),
  useCommentsUI,
});
