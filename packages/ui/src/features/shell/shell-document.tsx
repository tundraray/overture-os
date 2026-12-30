'use client';

import type {
  CommentOptions,
  DocumentComments,
  DocumentParts,
} from '../../documents/document-parts';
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

/** What documents draw of the chat. */
export const DOCUMENT_PARTS: DocumentParts = {
  Markdown: DocumentMarkdown,
  CodeHeader: CodeBlockHeader,
  useCommentsUI,
};
