'use client';

import {
  useEffect,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { TextPopover } from '@/components/ui/popover';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import {
  COMMENT_MARK_ATTRIBUTE,
  CommentActionContext,
} from '@/features/chat/block-editor/comment-action';
import { textPlace } from '@/features/chat/block-editor/text-place';
import type { Comments } from './use-comments';

/** The comments of the text and where they are read. */
export type TextComments = {
  comments: Comments;
  /** Opens the comments in place of the text; null while they stand beside it. */
  openList: (() => void) | null;
};

/**
 * The text of an editor whose phrases can be commented: it marks the phrases, gives the menus over the text «Comment»
 * and leads from a pressed phrase to its comment.
 */
export function CommentedText({
  editor,
  textVersion,
  blocked,
  comments,
  openList,
  children,
}: TextComments & {
  editor: BlockEditor;
  /** Changes when another saved text stands in the editor: the phrases are looked up again. */
  textVersion: number | string;
  /** Why no comment can be left now; null when one can. */
  blocked: string | null;
  children: ReactNode;
}) {
  const t = useTranslations('agents.documents.comments');
  const { phrases, markedId, setStarts, goTo, setGoTo } = comments;
  /** The pressed phrase and its comments, the shortest quote first. */
  const [pressed, setPressed] = useState<string[] | null>(null);

  useEffect(() => {
    setStarts(editor.comments.show(phrases));
  }, [editor, phrases, textVersion, setStarts]);
  useEffect(() => {
    editor.comments.select(markedId);
  }, [editor, markedId]);
  // After the marks: the phrase is where they say.
  useEffect(() => {
    if (goTo === null) return;
    const range = editor.comments.rangeOf(goTo.id);
    setGoTo(null);
    if (range === null) return;
    const { node } = editor.view.domAtPos(range.from, 1);
    const element = node instanceof Element ? node : node.parentElement;
    element?.scrollIntoView({ block: 'center' });
    if (goTo.focus) editor.comments.focusPhrase(goTo.id);
  }, [editor, goTo, setGoTo]);

  const onClick = ({ target }: MouseEvent): void => {
    const ids: string[] = [];
    let mark =
      target instanceof Element
        ? target.closest(`[${COMMENT_MARK_ATTRIBUTE}]`)
        : null;
    while (mark !== null) {
      const id = mark.getAttribute(COMMENT_MARK_ATTRIBUTE);
      if (phrases.some((phrase) => phrase.id === id && phrase.marked))
        ids.push(id ?? '');
      mark = mark.parentElement?.closest(`[${COMMENT_MARK_ATTRIBUTE}]`) ?? null;
    }
    // A selected phrase is on its way to a comment of its own.
    if (ids.length === 0 || document.getSelection()?.isCollapsed === false)
      return;
    const lengthOf = (id: string): number =>
      phrases.find((phrase) => phrase.id === id)?.quote.length ?? 0;
    ids.sort((a, b) => lengthOf(a) - lengthOf(b));
    if (openList !== null) {
      setPressed(ids);
      return;
    }
    const at = markedId === null ? -1 : ids.indexOf(markedId);
    comments.select(ids[(at + 1) % ids.length]);
  };
  const toComment = (id: string): void => {
    comments.select(id);
    openList?.();
    // The list is on the page only after the text gives way to it.
    requestAnimationFrame(() => comments.focusCard(id));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'F6' || comments.selectedId === null) return;
    event.preventDefault();
    toComment(comments.selectedId);
  };

  const range = pressed === null ? null : editor.comments.rangeOf(pressed[0]);
  return (
    <CommentActionContext
      value={{
        blocked,
        start: (selected) => {
          const place = editor.comments.placeOf(selected);
          if (place === null) return;
          comments.startNew(place);
          openList?.();
        },
      }}
    >
      <div onClick={onClick} onKeyDown={onKeyDown} className="contents">
        {children}
      </div>
      {pressed !== null && range !== null && (
        <TextPopover
          anchor={textPlace(editor.view, range.from, range.to)}
          onClose={() => setPressed(null)}
          className="p-1"
        >
          <Button
            variant="ghost"
            size="sm"
            className="touch:h-9"
            onClick={() => {
              setPressed(null);
              toComment(pressed[0]);
            }}
          >
            {t('onPhrase', { count: pressed.length })}
          </Button>
        </TextPopover>
      )}
    </CommentActionContext>
  );
}
