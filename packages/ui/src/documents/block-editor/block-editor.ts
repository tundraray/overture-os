import {
  defaultValueCtx,
  Editor,
  editorViewCtx,
  editorViewOptionsCtx,
  markdownSourceKey,
  preserveSourceCtx,
  remarkStringifyOptionsCtx,
  rootCtx,
} from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { clipboard } from '@milkdown/kit/plugin/clipboard';
import { history } from '@milkdown/kit/plugin/history';
import {
  codeBlockSchema,
  commands as commonmarkCommands,
  plugins as commonmarkPlugins,
  schema as commonmarkSchema,
  emphasisKeymap,
  hardbreakKeymap,
  headingKeymap,
  imageSchema,
  inlineCodeKeymap,
  listItemKeymap,
  remarkPreserveEmptyLinePlugin,
  strongKeymap,
  syncHeadingIdPlugin,
} from '@milkdown/kit/preset/commonmark';
import {
  commands as gfmCommands,
  pasteRules as gfmPasteRules,
  plugins as gfmPlugins,
  schema as gfmSchema,
  remarkGFMPlugin,
  tableKeymap,
  taskCheckboxPlugin,
} from '@milkdown/kit/preset/gfm';
import { redo, redoDepth, undo, undoDepth } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, type Transaction } from '@milkdown/kit/prose/state';
import type { EditorView, NodeViewConstructor } from '@milkdown/kit/prose/view';
import {
  $prose,
  $view,
  setMarkdown,
  setMarkdownSource,
} from '@milkdown/kit/utils';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { AppLogger } from '../../app-platform';
import { matchShortcut } from '../../keyboard-shortcuts';
import {
  CODE_BLOCK_CLASS,
  CODE_BLOCK_WRAPPER_CLASS,
} from '../../markdown-classes';

import { assembleMarkdown } from './assemble-markdown';
import { readVerbatim } from './block-kinds';
import { createBlocks, type BlockChange, type Blocks } from './blocks';
import { codeColours } from './code-colours';
import { createCommentMarks, type CommentMarks } from './comment-marks';
import { imageMarkdown, ownSchemas, setNodeClasses } from './node-looks';
import { pastePictures } from './paste-pictures';
import { definedNames, plainCharacters } from './plain-characters';
import { createTextMenus, type TextMenus } from './text-menus';
import {
  DRAWN_CODE,
  formulaSchema,
  verbatimSchema,
  verbatimSource,
} from './verbatim-nodes';

/** What a place shows: a chart, a diagram, a formula, an HTML block or an image's link, or a code block's header. */
export type Drawn =
  /** `inline` stands in a line of text. */
  | { kind: 'markdown'; text: string; inline: boolean }
  /** Markup the editor cannot format, as its source. */
  | { kind: 'asIs'; text: string }
  | { kind: 'codeHeader'; language: string; readCode: () => string };

/** A place in the text the components of the reading view draw into: `dom` is its element inside the editor. */
type DrawnPlace = { id: number; dom: HTMLElement; shows: Drawn };

type BlockEditorState = {
  /** The document differs from the saved one. */
  changed: boolean;
  /** About how long the document is as Markdown: the saved text's length and how much the document grew since. */
  estimatedLength: number;
  canUndo: boolean;
  canRedo: boolean;
  drawn: readonly DrawnPlace[];
};

/**
 * A live editor of one document. It lives apart from the page: `element` can be taken off and put back, and the text,
 * the caret and the undo steps stay. It knows neither the conversation nor the document's version.
 */
export type BlockEditor = {
  element: HTMLElement;
  state: StoreApi<BlockEditorState>;
  view: EditorView;
  menus: TextMenus;
  blocks: Blocks;
  comments: CommentMarks;
  /** The document as Markdown: what was not edited comes back as it was. Throws when the document cannot be written. */
  markdown: () => string;
  /**
   * Puts a new saved text in: only the blocks that differ change, the caret stays at its block and the change is not an
   * undo step. False when the text cannot be read; the document then stays as it was.
   */
  replaceSaved: (markdown: string) => boolean;
  /** The document was saved as `markdown`: it is the saved one now, and the undo steps stay. */
  markSaved: (markdown: string) => void;
  undo: () => void;
  redo: () => void;
  destroy: () => void;
};

/** These change the document by themselves on load, or write an empty paragraph as HTML. */
const LEFT_OUT = new Set(
  [syncHeadingIdPlugin, remarkPreserveEmptyLinePlugin].flat(),
);

const NO_KEYS = { shortcuts: [] };

/** How the serializer writes a changed block: as the agents write, with typed characters safe for the reading view. */
function setMarkdownStyle(ctx: Ctx): void {
  ctx.set(remarkGFMPlugin.options.key, {
    tablePipeAlign: false,
    tableCellPadding: true,
  });

  ctx.update(remarkStringifyOptionsCtx, (options) => {
    const writeText = options.handlers?.text;
    if (writeText === undefined || writeText === null) {
      throw new Error('the serializer has no text handler');
    }

    const text: typeof writeText = (node, parent, state, info) =>
      plainCharacters(writeText(node, parent, state, info), {
        after: info.after,
        whole:
          parent?.children.length === 1 &&
          ['paragraph', 'heading', 'tableCell'].includes(parent.type),
        names: () =>
          definedNames(
            markdownSourceKey.getState(ctx.get(editorViewCtx).state)?.current
              ?.source ?? '',
          ),
      });

    const handlers = {
      ...options.handlers,
      text,
      [DRAWN_CODE]: ({ value }: { value: string }) => value,
    };

    return { ...options, bullet: '-' as const, rule: '-' as const, handlers };
  });
}

type BlockEditorOptions = {
  logger: AppLogger;
  markdown: string;
  texts: {
    /** Names the text for a screen reader, and `description` tells it the keys. */
    label: string;
    description: string;
    /** Stands in an empty paragraph with the caret. */
    hint: string;
    /** Says of a marked phrase that it has a comment. */
    commented: string;
  };
  /** False for a text that is only read and commented. */
  editable: boolean;
  /** A paste had a picture, which is not pasted. */
  onPictureLeftOut: () => void;
  /** A block was moved or taken away by its menu, keys or handle. */
  onBlockChange: (change: BlockChange) => void;
};

/** Creates the editor off the page. */
export async function createBlockEditor({
  markdown,
  logger,
  texts,
  editable,
  onPictureLeftOut,
  onBlockChange,
}: BlockEditorOptions): Promise<BlockEditor> {
  const element = document.createElement('div');
  element.className = 'block-editor';

  const state = createStore<BlockEditorState>()(() => ({
    changed: false,
    estimatedLength: markdown.length,
    canUndo: false,
    canRedo: false,
    drawn: [],
  }));

  /** Holds the saved document and tells how the current one stands to it. */
  const watchChanges = $prose(() => {
    const saved: Plugin<Node> = new Plugin<Node>({
      state: {
        init: (_config, { doc }) => doc,
        // A transaction that names the document's Markdown brings a saved text, with what plugins add to it.
        apply: (transaction, doc) => {
          const cause: Transaction =
            transaction.getMeta('appendedTransaction') ?? transaction;

          return cause.getMeta(markdownSourceKey) === undefined
            ? doc
            : transaction.doc;
        },
      },
      view: () => ({
        update: ({ state: now }, previous) => {
          const savedDoc = saved.getState(now);
          if (
            savedDoc === undefined ||
            (now.doc === previous.doc && savedDoc === saved.getState(previous))
          ) {
            return;
          }

          const savedLength =
            markdownSourceKey.getState(now)?.current?.source.length ?? 0;

          state.setState({
            changed: !savedDoc.eq(now.doc),
            estimatedLength:
              savedLength + now.doc.content.size - savedDoc.content.size,
            canUndo: undoDepth(now) > 0,
            canRedo: redoDepth(now) > 0,
          });
        },
      }),
    });

    return saved;
  });

  let lastId = 0;

  /** Has the reading view's components draw into `dom`; the answer takes the place away. */
  const draw = (dom: HTMLElement, shows: Drawn): (() => void) => {
    lastId += 1;
    const place = { id: lastId, dom, shows };
    state.setState(({ drawn }) => ({ drawn: [...drawn, place] }));
    return () =>
      state.setState(({ drawn }) => ({
        drawn: drawn.filter((other) => other !== place),
      }));
  };

  const drawnView =
    (showsOf: (node: Node) => Drawn): NodeViewConstructor =>
    (node) => {
      const inline = node.isInline;
      const dom = document.createElement(inline ? 'span' : 'div');
      dom.dataset.drawn = inline ? 'inline' : 'block';
      return {
        dom,
        // What is drawn inside works as in the reading view and is not the editor's text.
        stopEvent: () => true,
        ignoreMutation: () => true,
        destroy: draw(dom, showsOf(node)),
      };
    };

  /** The code is the editor's text; the header above it is drawn. */
  const codeView: NodeViewConstructor = (first) => {
    let node = first;
    const dom = document.createElement('div');
    dom.className = CODE_BLOCK_WRAPPER_CLASS;
    const header = document.createElement('div');
    header.contentEditable = 'false';
    const pre = document.createElement('pre');
    pre.className = CODE_BLOCK_CLASS;
    const code = document.createElement('code');
    pre.append(code);
    dom.append(header, pre);
    return {
      dom,
      contentDOM: code,
      update: (next) => {
        if (!next.hasMarkup(node.type, node.attrs, node.marks)) return false;

        node = next;
        return true;
      },
      stopEvent: ({ target }) =>
        target instanceof window.Node && header.contains(target),
      ignoreMutation: ({ target }) => header.contains(target),
      destroy: draw(header, {
        kind: 'codeHeader',
        language: node.attrs.language,
        readCode: () => node.textContent,
      }),
    };
  };

  const verbatimShows = ({ attrs: { raw: text } }: Node): Drawn =>
    readVerbatim(text).kind === 'asIs'
      ? { kind: 'asIs', text }
      : { kind: 'markdown', text, inline: false };

  const inlineShows =
    (textOf: (node: Node) => string) =>
    (node: Node): Drawn => ({
      kind: 'markdown',
      text: textOf(node),
      inline: true,
    });

  const textMenus = createTextMenus(texts.hint);
  const blocks = createBlocks(onBlockChange);
  const commentMarks = createCommentMarks(texts.commented);

  const editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, element);
      ctx.set(defaultValueCtx, markdown);
      ctx.set(preserveSourceCtx, true);

      ctx.set(editorViewOptionsCtx, {
        editable: () => editable,
        attributes: {
          class: 'aui-md text-reading',
          'aria-label': texts.label,
          ...(editable
            ? { 'aria-description': texts.description }
            : // Focus tells the menus that the selection is in this text.
              { role: 'document', tabindex: '0' }),
        },
      });

      setMarkdownStyle(ctx);
      setNodeClasses(ctx);

      // Ctrl+Alt types a character on some keyboards.
      ctx.update(headingKeymap.key, (keys) => ({
        ...keys,
        TurnIntoH1: NO_KEYS,
        TurnIntoH2: NO_KEYS,
        TurnIntoH3: NO_KEYS,
        TurnIntoH4: NO_KEYS,
        TurnIntoH5: NO_KEYS,
        TurnIntoH6: NO_KEYS,
      }));
    })
    .use(verbatimSource)
    .use([commonmarkSchema, commonmarkCommands].flat())
    .use(commonmarkPlugins.filter((plugin) => !LEFT_OUT.has(plugin)))
    .use([gfmSchema, gfmPasteRules, gfmCommands, gfmPlugins].flat())
    .use(
      [
        hardbreakKeymap,
        headingKeymap,
        listItemKeymap,
        emphasisKeymap,
        strongKeymap,
        inlineCodeKeymap,
        tableKeymap,
      ].flat(),
    )
    .use(ownSchemas.flat())
    .use([verbatimSchema, formulaSchema].flat())
    .use([
      $view(verbatimSchema.node, () => drawnView(verbatimShows)),
      $view(formulaSchema.node, () =>
        drawnView(inlineShows(({ attrs }) => attrs.raw)),
      ),
      $view(imageSchema.node, () => drawnView(inlineShows(imageMarkdown))),
      $view(codeBlockSchema.node, () => codeView),
    ])
    .use(taskCheckboxPlugin)
    .use(codeColours(logger))
    .use(history)
    .use(pastePictures(onPictureLeftOut))
    .use(clipboard)
    .use(textMenus.plugin)
    .use(blocks.plugin)
    .use(commentMarks.plugin)
    .use(watchChanges)
    .create();

  const view = editor.ctx.get(editorViewCtx);

  // The shell takes both Ctrl+B and ⌘+B for the sidebar; the library handles only the one of this platform.
  element.addEventListener('keydown', (event) => {
    if (
      event.target === view.dom &&
      matchShortcut(event) === 'toggle-sidebar'
    ) {
      event.preventDefault();
    }
  });

  return {
    element,
    state,
    view,
    menus: textMenus.actions(editor.ctx),
    blocks: blocks.actions(editor.ctx),
    comments: commentMarks.actions(editor.ctx),
    markdown: () => assembleMarkdown(editor.ctx, view.state, logger),
    replaceSaved: (text) =>
      setMarkdown(text, {
        addToHistory: false,
        // A text composed by an input method is a change already, so it is never waited for and overwritten.
        deferWhileComposing: false,
      })(editor.ctx),
    markSaved: (text) => setMarkdownSource(text)(editor.ctx),
    undo: () => void undo(view.state, view.dispatch),
    redo: () => void redo(view.state, view.dispatch),
    destroy: () => {
      editor.destroy().catch((error: unknown) => {
        logger.error('document editor: not destroyed', { error });
      });
    },
  };
}
