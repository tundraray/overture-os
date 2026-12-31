import { editorViewCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

import { COMMENT_MARK_ATTRIBUTE } from './comment-action';
import { findPlace, placeAt, type CommentPlace } from './comment-place';
import type { SelectedText } from './text-menus';

/** The phrase of a comment; one without a mark is only looked up. */
export type CommentPhrase = CommentPlace & { id: string; marked: boolean };

export type CommentMarks = {
  /** Finds the phrases in the text and marks them; the answer is where each starts, null for one that is not there. */
  show: (
    phrases: readonly CommentPhrase[],
  ) => ReadonlyMap<string, number | null>;
  /** The mark of this comment stands out. */
  select: (id: string | null) => void;
  /** Where a found phrase stands now. */
  rangeOf: (id: string) => SelectedText | null;
  /** The place of a comment on a part of the document; null when it has no text. */
  placeOf: (range: SelectedText) => CommentPlace | null;
  /** Puts the caret at the start of the phrase, with focus in the text. */
  focusPhrase: (id: string) => void;
};

/** A run of characters of the document and where it starts in the visible text. */
type Run = { offset: number; pos: number; length: number };

/** What a node adds to the visible text by itself. */
function shownText(node: Node): string {
  if (node.isText) return node.text ?? '';

  return node.type.name === 'hardbreak' ? '\n' : '';
}

/** The text as it reads: no Markdown marks, a line break between blocks, no charts or formulas. */
function readVisible(doc: Node): { text: string; runs: Run[] } {
  let text = '';
  const runs: Run[] = [];

  doc.descendants((node, pos) => {
    if (node.isTextblock && text !== '') text += '\n';

    const shown = shownText(node);

    if (shown === '') return;

    runs.push({ offset: text.length, pos, length: shown.length });
    text += shown;
  });

  return { text, runs };
}

/** The visible text a range of the document covers. */
function spanOf(runs: readonly Run[], { from, to }: SelectedText) {
  const covered = runs.filter(
    ({ pos, length }) => pos < to && pos + length > from,
  );

  const first = covered[0];
  const last = covered.at(-1);
  if (first === undefined || last === undefined) return null;

  return {
    start: first.offset + Math.max(0, from - first.pos),
    end: last.offset + Math.min(last.length, to - last.pos),
  };
}

type FoundPhrase = SelectedText & { marked: boolean };

type Marks = {
  ranges: ReadonlyMap<string, FoundPhrase>;
  selected: string | null;
};

const marksKey = new PluginKey<Marks>('COMMENT_MARKS');

/** The marks of the commented phrases; they follow their words while the text is edited. `description` says what a mark is. */
export function createCommentMarks(description: string) {
  const plugin = $prose(
    () =>
      new Plugin<Marks>({
        key: marksKey,
        state: {
          init: () => ({ ranges: new Map(), selected: null }),
          apply: (tr, marks) => {
            const next: Partial<Marks> | undefined = tr.getMeta(marksKey);
            if (next !== undefined) return { ...marks, ...next };
            if (!tr.docChanged) return marks;

            const ranges = new Map(
              [...marks.ranges].map(([id, { from, to, marked }]) => [
                id,
                {
                  from: tr.mapping.map(from, 1),
                  to: tr.mapping.map(to, -1),
                  marked,
                },
              ]),
            );

            return { ...marks, ranges };
          },
        },
        props: {
          decorations: (state) => {
            const marks = marksKey.getState(state);
            if (marks === undefined || marks.ranges.size === 0) return null;

            return DecorationSet.create(
              state.doc,
              [...marks.ranges]
                .filter(([, { from, to, marked }]) => marked && from < to)
                .map(([id, { from, to }]) =>
                  Decoration.inline(from, to, {
                    nodeName: 'mark',
                    [COMMENT_MARK_ATTRIBUTE]: id,
                    'aria-description': description,
                    ...(id === marks.selected && { 'data-selected': '' }),
                  }),
                ),
            );
          },
        },
      }),
  );

  const actions = (ctx: Ctx): CommentMarks => {
    const view = ctx.get(editorViewCtx);

    const change = (marks: Partial<Marks>): void =>
      view.dispatch(view.state.tr.setMeta(marksKey, marks));

    const rangeOf = (id: string): SelectedText | null =>
      marksKey.getState(view.state)?.ranges.get(id) ?? null;

    return {
      show: (phrases) => {
        const { text, runs } = readVisible(view.state.doc);
        const starts = new Map<string, number | null>();
        const ranges = new Map<string, FoundPhrase>();

        for (const phrase of phrases) {
          const span = findPlace(text, phrase);
          starts.set(phrase.id, span?.start ?? null);
          if (span === null) continue;

          const first = runs.find(
            ({ offset, length }) => offset + length > span.start,
          );

          const last = runs.findLast(({ offset }) => offset < span.end);
          if (first === undefined || last === undefined) continue;

          ranges.set(phrase.id, {
            from: first.pos + Math.max(0, span.start - first.offset),
            to: last.pos + Math.min(last.length, span.end - last.offset),
            marked: phrase.marked,
          });
        }

        change({ ranges });
        return starts;
      },
      select: (selected) => change({ selected }),
      rangeOf,
      placeOf: (range) => {
        const { text, runs } = readVisible(view.state.doc);
        const span = spanOf(runs, range);
        return span === null ? null : placeAt(text, span);
      },
      focusPhrase: (id) => {
        const range = rangeOf(id);
        if (range === null) return;

        view.focus();

        view.dispatch(
          view.state.tr.setSelection(
            TextSelection.create(view.state.doc, range.from),
          ),
        );
      },
    };
  };

  return { plugin, actions };
}
