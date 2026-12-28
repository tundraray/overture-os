'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  DocumentContext,
  DocumentMarkupContext,
  type CommentOptions,
  type DocumentComments,
} from '@overture-os/ui';
import { useShellServices } from '@/lib/shell/shell-services';
import { spacePath } from '@/lib/shell-route';
import { logger } from '@/lib/logger';
import { readErrors } from '@/hooks/use-resource';
import { useReloadOnChange } from '@/components/session-task-list';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import { CodeBlockHeader } from '@/features/chat/content/markdown-text';
import { useComments } from '@/features/chat/comments/use-comments';
import { CommentedText } from '@/features/chat/comments/commented-text';
import { CommentsList } from '@/features/chat/comments/comments-list';

function useWebComments(options: CommentOptions): DocumentComments {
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
export function WebDocumentPlatform({ children }: { children: ReactNode }) {
  const { apiClient, announcer, editDrafts, leaveGuard, live } =
    useShellServices();
  const router = useRouter();
  return (
    <DocumentMarkupContext
      value={{ Markdown: DocumentMarkdown, CodeHeader: CodeBlockHeader }}
    >
      <DocumentContext
        value={{
          apiClient,
          announcer,
          editDrafts,
          leaveGuard,
          logger,
          readErrors,
          leave: () => router.push(spacePath()),
          useCommentsUI: useWebComments,
          useCopy: useCopyToClipboard,
          useReload: useReloadOnChange,
          onReady: live.onReady,
        }}
      >
        {children}
      </DocumentContext>
    </DocumentMarkupContext>
  );
}
