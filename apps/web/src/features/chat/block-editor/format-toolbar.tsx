'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Toolbar } from '@base-ui/react/toolbar';
import {
  Bold,
  Code,
  Italic,
  Link,
  MessageSquarePlus,
  Strikethrough,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { TextPopover } from '@/components/ui/popover';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import { useCommentAction } from '@/features/chat/block-editor/comment-action';
import type {
  Format,
  SelectedText,
} from '@/features/chat/block-editor/text-menus';
import { textPlace } from '@/features/chat/block-editor/text-place';
import { cn } from '@/lib/utils';

const FORMATS: ReadonlyArray<{ format: Format; Icon: LucideIcon }> = [
  { format: 'strong', Icon: Bold },
  { format: 'emphasis', Icon: Italic },
  { format: 'strikethrough', Icon: Strikethrough },
  { format: 'code', Icon: Code },
];

/** Whether the text or its toolbar has focus. */
export function useTextFocused(
  { element }: BlockEditor,
  toolbar: RefObject<HTMLElement | null>,
): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const isHere = (target: EventTarget | null): boolean =>
      target instanceof Node &&
      (element.contains(target) || toolbar.current?.contains(target) === true);
    const onFocusIn = ({ target }: FocusEvent): void =>
      setFocused(isHere(target));
    const onFocusOut = ({ relatedTarget }: FocusEvent): void =>
      setFocused(isHere(relatedTarget));
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [element, toolbar]);
  return focused;
}

/** Whether the pointer is down in the text: a selection it makes is not finished. */
function usePressing({ element }: BlockEditor): boolean {
  const [pressing, setPressing] = useState(false);
  useEffect(() => {
    const onPress = ({ target }: PointerEvent): void => {
      if (target instanceof Node && element.contains(target)) setPressing(true);
    };
    const onRelease = (): void => setPressing(false);
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('pointerup', onRelease);
    document.addEventListener('pointercancel', onRelease);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      document.removeEventListener('pointerup', onRelease);
      document.removeEventListener('pointercancel', onRelease);
    };
  }, [element]);
  return pressing;
}

/** The toolbar over the text selected by a mouse or a keyboard: Alt+F10 leads into it, the arrows go along it and Esc returns to the text. */
export function FormatToolbar({
  editor,
  selected,
}: {
  editor: BlockEditor;
  /** Null while nothing is selected or another menu is open. */
  selected: SelectedText | null;
}) {
  const t = useTranslations('agents.documents.editor.format');
  const toolbarRef = useRef<HTMLDivElement>(null);
  const focused = useTextFocused(editor, toolbarRef);
  const pressing = usePressing(editor);
  const { element, view } = editor;
  const from = selected?.from ?? 0;
  const to = selected?.to ?? 0;
  const anchor = useMemo(() => textPlace(view, from, to), [view, from, to]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'F10' || !event.altKey) return;
      const first = toolbarRef.current?.querySelector('button');
      if (!first) return;
      event.preventDefault();
      first.focus();
    };
    element.addEventListener('keydown', onKeyDown);
    return () => element.removeEventListener('keydown', onKeyDown);
  }, [element]);

  if (selected === null || !focused || pressing) return null;
  return (
    <TextPopover
      anchor={anchor}
      side="top"
      sideOffset={8}
      align="center"
      role="presentation"
      // Under a finger the system's own menu stands there.
      className="w-auto p-1 pointer-coarse:hidden"
    >
      <Toolbar.Root
        ref={toolbarRef}
        aria-label={t('label')}
        className="flex gap-1"
        // The press leaves focus and the selection in the text.
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          view.focus();
        }}
      >
        {view.editable && <FormatButtons editor={editor} className="size-7" />}
        <CommentButton editor={editor} className="size-7" />
      </Toolbar.Root>
    </TextPopover>
  );
}

/** The buttons of the formats at the caret or in the selection; a link needs a selected text or a link at the caret. */
export function FormatButtons({
  editor: { menus },
  className,
}: {
  editor: BlockEditor;
  className: string;
}) {
  const t = useTranslations('agents.documents.editor.format');
  const { selected, formats } = useStore(menus.state);
  return (
    <>
      {FORMATS.map(({ format, Icon }) => (
        <ToolbarButton
          key={format}
          label={t(format)}
          on={formats?.[format] ?? false}
          disabled={formats === null}
          className={className}
          onPress={() => menus.toggle(format)}
        >
          <Icon aria-hidden />
        </ToolbarButton>
      ))}
      <ToolbarButton
        label={t('link')}
        on={formats?.link ?? false}
        disabled={selected === null && formats?.link !== true}
        className={className}
        onPress={menus.openLink}
      >
        <Link aria-hidden />
      </ToolbarButton>
    </>
  );
}

/** «Comment» on the selected text, after the formats where the text can be changed. */
export function CommentButton({
  editor: { menus, view },
  className,
}: {
  editor: BlockEditor;
  className: string;
}) {
  const t = useTranslations('agents.documents.comments');
  const action = useCommentAction();
  const selected = useStore(menus.state, (state) => state.selected);
  if (action === null) return null;
  return (
    <>
      {view.editable && (
        <Toolbar.Separator className="bg-border-hairline my-1 w-px shrink-0 self-stretch" />
      )}
      <ToolbarButton
        label={action.blocked ?? t('add')}
        disabled={action.blocked !== null || selected === null}
        className={className}
        onPress={() => {
          if (selected !== null) action.start(selected);
        }}
      >
        <MessageSquarePlus aria-hidden />
      </ToolbarButton>
    </>
  );
}

export function ToolbarButton({
  label,
  on,
  disabled,
  className,
  onPress,
  children,
}: {
  label: string;
  /** Whether the format is on; left out by a button that does one thing. */
  on?: boolean;
  disabled?: boolean;
  className: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Toolbar.Button
      aria-pressed={on}
      disabled={disabled}
      onClick={onPress}
      render={
        <TooltipIconButton
          tooltip={label}
          side="top"
          className={cn('aria-disabled:opacity-50', className)}
        />
      }
    >
      {children}
    </Toolbar.Button>
  );
}
