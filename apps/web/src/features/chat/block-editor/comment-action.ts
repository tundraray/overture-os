import { createContext, useContext } from 'react';
import type { SelectedText } from '@/features/chat/block-editor/text-menus';

/** The attribute of a marked phrase with the comment's id. */
export const COMMENT_MARK_ATTRIBUTE = 'data-comment-mark';

/** «Comment» in the menus over the text. */
export type CommentAction = {
  /** Why no comment can be left now; null when one can. */
  blocked: string | null;
  /** Begins a comment on a part of the text. */
  start: (range: SelectedText) => void;
};

/** Given by the text whose document takes comments; without it the menus have no «Comment». */
export const CommentActionContext = createContext<CommentAction | null>(null);

export const useCommentAction = (): CommentAction | null =>
  useContext(CommentActionContext);
