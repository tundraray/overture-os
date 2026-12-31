import { commandsCtx, editorViewCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import {
  emphasisSchema,
  inlineCodeSchema,
  linkSchema,
  paragraphSchema,
  strongSchema,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  strikethroughSchema,
  toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm';
import { getMarkRange, isMarkActive } from '@milkdown/kit/prose';
import {
  AllSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import {
  Decoration,
  DecorationSet,
  type EditorView,
} from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { shallow } from 'zustand/shallow';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { followLink, type LinkOpener } from '../../answer-link';
import { linkPolicy } from '../../markdown-policy';

import { emptyParagraphAt, insertBlock, type InsertKind } from './insert-block';

export type InsertMenu = {
  kind: 'insert';
  /** The slash that opened the menu; a button opens it without one. */
  prefix: '/' | '';
  /** The slash and what is typed after it, up to the caret. */
  from: number;
  to: number;
  query: string;
};
export type LinkCard = {
  kind: 'link';
  from: number;
  to: number;
  /** Null while the text is not a link yet. */
  href: string | null;
  /** Opened by its button, so focus goes into the card; a click on the link leaves the caret in the text. */
  takesFocus: boolean;
};

/** The formats the library toggles; a link has an address, so it has its card. */
export type Format = 'strong' | 'emphasis' | 'strikethrough' | 'code';

type Formats = Readonly<Record<Format | 'link', boolean>>;

/** A selection in the text. */
export type SelectedText = { from: number; to: number };

/** What the menus over the text show. It changes with the selection and the open menu, not with every character. */
export type TextMenusState = {
  menu: InsertMenu | LinkCard | null;
  selected: SelectedText | null;
  /** The formats of the selection or at the caret; null where a text takes none: in code and at a chosen block. */
  formats: Formats | null;
};

export type TextMenus = {
  state: StoreApi<TextMenusState>;
  close: () => void;
  /** Opens the insert menu in the block at `pos` when it is an empty paragraph, otherwise in a new one below it. */
  openInsert: (pos: number) => void;
  /** Puts the block in place of the slash and what is typed after it. */
  insert: (kind: InsertKind) => void;
  toggle: (format: Format) => void;
  /** Opens the card of the link at the caret or the first one in the selection, or of a new link for the selected text. */
  openLink: () => void;
  /** Gives the text of the open card the address. */
  setLink: (href: string) => void;
  removeLink: () => void;
  /** Who opens the links of the text while it is on the page; null leaves them to the browser. */
  setLinkOpener: (open: LinkOpener | null) => void;
};

const TOGGLES = {
  strong: toggleStrongCommand,
  emphasis: toggleEmphasisCommand,
  strikethrough: toggleStrikethroughCommand,
  code: toggleInlineCodeCommand,
} as const;

const openMenu = new PluginKey<TextMenusState['menu']>('OPEN_TEXT_MENU');

/** The menu after a change: the insert menu follows its slash, the link card goes with any edit or another place. */
function follow(
  menu: TextMenusState['menu'],
  tr: Transaction,
): TextMenusState['menu'] {
  if (menu === null) return null;

  const { empty, $from, from, to } = tr.selection;
  if (menu.kind === 'link') {
    return tr.docChanged ||
      (tr.selectionSet && (from < menu.from || to > menu.to))
      ? null
      : menu;
  }

  const start = tr.mapping.map(menu.from, -1);
  if (!empty || start < $from.start() || start > from) return null;

  const typed = tr.doc.textBetween(start, from, null, '\ufffc');
  const { prefix } = menu;
  return typed.startsWith(prefix)
    ? {
        kind: 'insert',
        prefix,
        from: start,
        to: from,
        query: typed.slice(prefix.length),
      }
    : null;
}

/** A slash typed at `at` in a text opens the menu: it starts the line or follows a space, and is not code. */
function opensMenu(ctx: Ctx, state: EditorState, at: number): boolean {
  const $at = state.doc.resolve(at);
  return (
    state.selection instanceof TextSelection &&
    !$at.parent.type.spec.code &&
    !isMarkActive(state, inlineCodeSchema.type(ctx)) &&
    ($at.parentOffset === 0 ||
      /\s/.test(state.doc.textBetween(at - 1, at, null, '\ufffc')))
  );
}

function formatsOf(ctx: Ctx, state: EditorState): Formats | null {
  const { selection } = state;
  const { $from, $to } = selection;
  if (
    !(
      selection instanceof TextSelection || selection instanceof AllSelection
    ) ||
    ($from.sameParent($to) && $from.parent.type.spec.code)
  ) {
    return null;
  }

  return {
    strong: isMarkActive(state, strongSchema.type(ctx)),
    emphasis: isMarkActive(state, emphasisSchema.type(ctx)),
    strikethrough: isMarkActive(state, strikethroughSchema.type(ctx)),
    code: isMarkActive(state, inlineCodeSchema.type(ctx)),
    link: isMarkActive(state, linkSchema.type(ctx)),
  };
}

function selectedText({ doc, selection }: EditorState): SelectedText | null {
  const { from, to } = selection;
  return doc.textBetween(from, to).trim() === '' ? null : { from, to };
}

function openAddress(
  href: string,
  place: Element,
  open: LinkOpener | null,
): void {
  const policy = linkPolicy(href);
  if (policy.kind === 'unsafe') return;
  if (open !== null) {
    followLink(policy, place, open);
  } else if (policy.kind === 'new-tab') {
    window.open(policy.href, '_blank', 'noopener,noreferrer');
  } else {
    window.location.assign(policy.href);
  }
}

/** The link around or right at a place of the document. */
function linkAt(
  ctx: Ctx,
  state: EditorState,
  pos: number,
): Omit<LinkCard, 'takesFocus'> | null {
  const range = getMarkRange(state.doc.resolve(pos), linkSchema.type(ctx));
  return range === undefined
    ? null
    : {
        kind: 'link',
        from: range.from,
        to: range.to,
        href: String(range.mark.attrs.href),
      };
}

/** The menus over the text of one editor and the plugin that follows its state; `hint` stands in an empty paragraph. */
export function createTextMenus(hint: string) {
  const store = createStore<TextMenusState>()(() => ({
    menu: null,
    selected: null,
    formats: null,
  }));

  let linkOpener: LinkOpener | null = null;

  const show = (view: EditorView, menu: TextMenusState['menu']): void =>
    view.dispatch(view.state.tr.setMeta(openMenu, menu));

  const plugin = $prose(
    (ctx) =>
      new Plugin<TextMenusState['menu']>({
        key: openMenu,
        state: {
          init: () => null,
          apply: (tr, menu) => {
            const opened: TextMenusState['menu'] | undefined =
              tr.getMeta(openMenu);

            return opened === undefined ? follow(menu, tr) : opened;
          },
        },
        view: () => ({
          update: ({ state }) => {
            const menu = openMenu.getState(state) ?? null;
            const shown = store.getState();
            const read = formatsOf(ctx, state);
            const formats = shallow(read, shown.formats) ? shown.formats : read;
            const selected = formats === null ? null : selectedText(state);
            if (
              menu !== shown.menu ||
              selected !== shown.selected ||
              formats !== shown.formats
            ) {
              store.setState({ menu, selected, formats });
            }
          },
        }),
        props: {
          handleTextInput: (view, from, _to, text, insertion) => {
            if (text !== '/' || !opensMenu(ctx, view.state, from)) return false;

            view.dispatch(
              insertion().setMeta(openMenu, {
                kind: 'insert',
                prefix: '/',
                from,
                to: from + 1,
                query: '',
              } satisfies InsertMenu),
            );

            return true;
          },
          // The card of a link opened from the text goes first; its block is chosen by the next Esc.
          handleKeyDown: (view, event) => {
            if (
              event.key !== 'Escape' ||
              openMenu.getState(view.state)?.kind !== 'link'
            ) {
              return false;
            }

            event.stopPropagation();
            show(view, null);
            return true;
          },
          handleDOMEvents: {
            blur: (view) => {
              if (openMenu.getState(view.state)?.kind === 'insert') {
                show(view, null);
              }
            },
            click: (view, event) => {
              const place =
                event.target instanceof Element
                  ? event.target.closest('a, [data-unsafe-href]')
                  : null;

              // A link inside a drawn chart or formula works as in the reading view.
              if (place?.closest('[data-drawn]') !== null) return;

              const link = linkAt(ctx, view.state, view.posAtDOM(place, 0));
              if (link === null) return;
              if (event.ctrlKey || event.metaKey || !view.editable) {
                event.preventDefault();
                openAddress(link.href ?? '', place, linkOpener);
              } else if (document.getSelection()?.isCollapsed !== false) {
                show(view, { ...link, takesFocus: false });
              }
            },
          },
          decorations: ({ doc, selection: { empty, $from } }) =>
            hint !== '' &&
            empty &&
            $from.parent.type === paragraphSchema.type(ctx) &&
            $from.parent.content.size === 0 &&
            $from.node(-1).type.spec.tableRole === undefined
              ? DecorationSet.create(doc, [
                  Decoration.node($from.before(), $from.after(), {
                    'data-hint': hint,
                  }),
                ])
              : null,
        },
      }),
  );

  const actions = (ctx: Ctx): TextMenus => {
    const view = ctx.get(editorViewCtx);
    const link = linkSchema.type(ctx);

    const openCard = (): LinkCard => {
      const menu = openMenu.getState(view.state);
      if (menu?.kind !== 'link') throw new Error('no link card is open');

      return menu;
    };

    return {
      state: store,
      close: () => show(view, null),
      openInsert: (pos) => {
        view.focus();
        const tr = emptyParagraphAt(ctx, view.state.tr, pos);
        const { from } = tr.selection;

        view.dispatch(
          tr
            .setMeta(openMenu, {
              kind: 'insert',
              prefix: '',
              from,
              to: from,
              query: '',
            } satisfies InsertMenu)
            .scrollIntoView(),
        );
      },
      insert: (kind) => {
        const menu = openMenu.getState(view.state);
        const { tr } = view.state;
        if (menu?.kind === 'insert') tr.delete(menu.from, menu.to);

        view.dispatch(insertBlock(ctx, tr, kind).setMeta(openMenu, null));
        view.focus();
      },
      toggle: (format) => void ctx.get(commandsCtx).call(TOGGLES[format].key),
      openLink: () => {
        const { doc, selection } = view.state;
        const { from, to, empty } = selection;
        let first: number | null = empty ? from : null;

        doc.nodesBetween(from, to, (node, pos) => {
          if (first === null && link.isInSet(node.marks)) first = pos;
        });

        const found = first === null ? null : linkAt(ctx, view.state, first);

        show(view, {
          ...(found ?? { kind: 'link', from, to, href: null }),
          takesFocus: true,
        });
      },
      setLink: (href) => {
        const { from, to } = openCard();

        view.dispatch(
          view.state.tr
            .removeMark(from, to, link)
            .addMark(from, to, link.create({ href })),
        );

        view.focus();
      },
      removeLink: () => {
        const { from, to } = openCard();
        view.dispatch(view.state.tr.removeMark(from, to, link));
        view.focus();
      },
      setLinkOpener: (open) => {
        linkOpener = open;
      },
    };
  };

  return { plugin, actions };
}
