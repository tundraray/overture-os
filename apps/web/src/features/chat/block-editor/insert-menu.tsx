'use client';

import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  Code,
  Heading,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Table,
  TextQuote,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { SEARCH_EMPTY } from '@/components/ui/combobox';
import { DROPDOWN_MENU_ROW } from '@/components/ui/dropdown-menu';
import { TextPopover } from '@/components/ui/popover';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import type { InsertKind } from '@/features/chat/block-editor/insert-block';
import type { InsertMenu as OpenInsertMenu } from '@/features/chat/block-editor/text-menus';
import { textPlace } from '@/features/chat/block-editor/text-place';

const ITEMS: ReadonlyArray<{ kind: InsertKind; Icon: LucideIcon }> = [
  { kind: 'heading', Icon: Heading },
  { kind: 'bulletList', Icon: List },
  { kind: 'numberedList', Icon: ListOrdered },
  { kind: 'taskList', Icon: ListTodo },
  { kind: 'table', Icon: Table },
  { kind: 'quote', Icon: TextQuote },
  { kind: 'code', Icon: Code },
  { kind: 'divider', Icon: Minus },
];

const hasModifier = (event: KeyboardEvent): boolean =>
  event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;

/**
 * The insert menu at the slash: what is typed after it picks the rows by name. Focus stays in the text, so the menu
 * takes its keys there before the editor does. Once nothing is found, a space takes the menu away.
 */
export function InsertMenu({
  editor,
  menu,
}: {
  editor: BlockEditor;
  menu: OpenInsertMenu;
}) {
  const t = useTranslations('agents.documents.editor.insert');
  const listId = useId();
  const [picked, setPicked] = useState({ query: '', index: 0 });
  const { from, to, query } = menu;
  const { view, menus } = editor;
  const anchor = useMemo(() => textPlace(view, from, to), [view, from, to]);

  const items = /^\s/.test(query)
    ? []
    : ITEMS.filter(({ kind }) =>
        t(kind).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      );
  const shown = items.length > 0 || !/\s/.test(query);
  const index = picked.query === query ? picked.index : 0;
  const optionId = (kind: InsertKind): string => `${listId}-${kind}`;
  const current = items.at(index);
  const currentId = current === undefined ? null : optionId(current.kind);

  /** Whether the key was the menu's. */
  const takeKey = (event: KeyboardEvent): boolean => {
    if (!shown || event.isComposing || hasModifier(event)) return false;
    if (event.key === 'Escape') {
      menus.close();
      return true;
    }
    if (current === undefined) return false;
    if (event.key === 'Enter') {
      menus.insert(current.kind);
      return true;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return false;
    setPicked({
      query,
      index: (index + step + items.length) % items.length,
    });
    return true;
  };
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (!takeKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const { element } = editor;
    const listen = (event: KeyboardEvent): void => onKeyDown(event);
    element.addEventListener('keydown', listen, true);
    return () => element.removeEventListener('keydown', listen, true);
  }, [editor]);

  // The text keeps focus, and a screen reader hears the picked row through it.
  useLayoutEffect(() => {
    if (currentId === null) return;
    view.dom.setAttribute('aria-controls', listId);
    view.dom.setAttribute('aria-activedescendant', currentId);
    document.getElementById(currentId)?.scrollIntoView({ block: 'nearest' });
    return () => {
      view.dom.removeAttribute('aria-controls');
      view.dom.removeAttribute('aria-activedescendant');
    };
  }, [view, listId, currentId]);

  if (!shown) return null;
  return (
    <TextPopover
      anchor={anchor}
      onClose={menus.close}
      role="presentation"
      // Above an on-screen keyboard the rows may not fit.
      className="max-h-(--available-height) w-60 overflow-y-auto p-1"
    >
      <div id={listId} role="listbox" aria-label={t('label')}>
        {items.map(({ kind, Icon }, at) => (
          <div
            key={kind}
            id={optionId(kind)}
            role="option"
            aria-selected={at === index}
            data-highlighted={at === index || undefined}
            className={DROPDOWN_MENU_ROW}
            onMouseMove={() => {
              if (at !== index) setPicked({ query, index: at });
            }}
            // The press leaves focus and the caret in the text.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => menus.insert(kind)}
          >
            <Icon aria-hidden />
            {t(kind)}
          </div>
        ))}
      </div>
      {items.length === 0 && (
        <p role="status" className={SEARCH_EMPTY}>
          {t('empty')}
        </p>
      )}
    </TextPopover>
  );
}
