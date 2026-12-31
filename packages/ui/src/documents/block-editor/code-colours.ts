import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import {
  Decoration,
  DecorationSet,
  type EditorView,
} from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

import type { AppLogger } from '../../app-platform';
import {
  colouredLines,
  highlighterFor,
  logNotColoured,
  readyFor,
} from '../../code-highlight';

const key = new PluginKey<DecorationSet>('codeColours');

/** A coloured piece of a code block, counted from the block's first character. */
type Piece = { from: number; to: number; style: string };

function piecesOf(node: Node): Piece[] | null {
  const { language } = node.attrs;
  const highlighter = readyFor(language);
  if (highlighter === null) return null;

  const pieces: Piece[] = [];
  let at = 0;

  for (const line of colouredLines(highlighter, node.textContent, language)) {
    for (const { content, style } of line) {
      const to = at + content.length;
      if (style !== undefined) {
        pieces.push({
          from: at,
          to,
          style: Object.entries(style)
            .map(([name, value]) => `${name}:${value}`)
            .join(';'),
        });
      }

      at = to;
    }

    at += 1;
  }

  return pieces;
}

function forEachCodeBlock(
  doc: Node,
  visit: (node: Node, pos: number) => void,
): void {
  doc.descendants((node, pos) => {
    if (node.type.name === 'code_block') visit(node, pos);

    return !node.isTextblock;
  });
}

/** Colours the code blocks as the reading view does; a block whose grammar is still loading is plain text until then. */
export const codeColours = (logger: AppLogger) =>
  $prose(() => {
    /** An unchanged block keeps its pieces: only the block being typed in is read again. */
    const known = new WeakMap<Node, Piece[]>();

    const decorate = (doc: Node): DecorationSet => {
      const decorations: Decoration[] = [];

      forEachCodeBlock(doc, (node, pos) => {
        const pieces = known.get(node) ?? piecesOf(node);
        if (pieces === null) return;

        known.set(node, pieces);

        for (const { from, to, style } of pieces) {
          decorations.push(
            Decoration.inline(pos + 1 + from, pos + 1 + to, {
              class: 'code-token',
              style,
            }),
          );
        }
      });

      return DecorationSet.create(doc, decorations);
    };

    const asked = new Set<string>();

    const loadGrammars = (view: EditorView): void =>
      forEachCodeBlock(view.state.doc, ({ attrs: { language } }) => {
        if (
          language === '' ||
          asked.has(language) ||
          readyFor(language) !== null
        ) {
          return;
        }

        asked.add(language);

        highlighterFor(language).then(
          (highlighter) => {
            if (highlighter !== null && !view.isDestroyed) {
              view.dispatch(view.state.tr.setMeta(key, true));
            }
          },
          (error: unknown) => logNotColoured(language, error, logger.warn),
        );
      });

    return new Plugin<DecorationSet>({
      key,
      state: {
        init: (_config, { doc }) => decorate(doc),
        apply: (tr, colours) =>
          tr.docChanged || tr.getMeta(key) === true
            ? decorate(tr.doc)
            : colours,
      },
      props: { decorations: (state) => key.getState(state) },
      view: (view) => {
        loadGrammars(view);
        return {
          update: (current, previous) => {
            if (current.state.doc !== previous.doc) loadGrammars(current);
          },
        };
      },
    });
  });
