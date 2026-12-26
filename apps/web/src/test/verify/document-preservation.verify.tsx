import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { TextMessagePartProvider } from '@assistant-ui/react';
import { MarkdownTextPrimitive } from '@assistant-ui/react-markdown';
import { markdownSourceKey } from '@milkdown/kit/core';
import { undo } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import type { EditorView } from '@milkdown/kit/prose/view';
import { diffLines } from 'diff';
import { renderToStaticMarkup } from 'react-dom/server';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { describe, expect, it } from 'vitest';
import { preprocessMath } from '@/features/chat/content/markdown-text';
import { moveUpAt, openEditor } from '@/test/document-edits';
import {
  FORM_LOSS_EXAMPLES,
  PRESERVATION_EXAMPLES,
} from './preservation-examples';

/**
 * Edits real documents one place at a time and compares what is saved with what was there. Run it after every update
 * of the editor library: `pnpm --filter web test:verify`. `DOCUMENTS_DIR` adds the `.md` files of a folder.
 */

const REPOSITORY = resolve(__dirname, '../../../../..');
const REPOSITORY_DOCUMENTS = [
  'README.md',
  'docs/features/document-coediting/prd.md',
  'docs/features/document-coediting/design-web.md',
  'docs/features/self-learning/prd.md',
  'docs/features/context-compaction/prd.md',
  'docs/features/agent-harness/design-core.md',
  'docs/features/app-builder/uxrd.md',
].map((path) => join(REPOSITORY, path));

const folder = process.env.DOCUMENTS_DIR;
const folderDocuments =
  folder === undefined
    ? []
    : readdirSync(folder)
        .filter((name) => name.endsWith('.md'))
        .map((name) => join(folder, name));

const documents: Array<[name: string, text: string]> = [
  ...Object.entries(PRESERVATION_EXAMPLES),
  ...Object.entries(FORM_LOSS_EXAMPLES),
  ...[...REPOSITORY_DOCUMENTS, ...folderDocuments].map(
    (path): [string, string] => [
      basename(path),
      readFileSync(path, 'utf8').replace(/\r\n/g, '\n'),
    ],
  ),
];

const PLACES_OF_A_KIND = 60;
const WORD = 'zqxword';

type Place = { node: Node; pos: number };

/** What the reading view makes of a text; a list item reads the same with and without paragraphs around its text. */
function meaningOf(text: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <TextMessagePartProvider text={text}>
      <MarkdownTextPrimitive
        remarkPlugins={[remarkGfm, remarkMath]}
        preprocess={preprocessMath}
        smooth={false}
      />
    </TextMessagePartProvider>,
  );
  for (const paragraph of root.querySelectorAll('li > p'))
    paragraph.replaceWith(...paragraph.childNodes);
  return root;
}
const written = (root: HTMLElement): string =>
  root.innerHTML.replace(/\s+/g, ' ').replace(/ ?(<[^>]+>) ?/g, '$1');

function evenly<T>(all: readonly T[], count: number): T[] {
  if (all.length <= count) return [...all];
  return Array.from(
    { length: count },
    (_, index) => all[Math.floor((index * all.length) / count)],
  );
}

function placesOf(doc: Node, wanted: (place: Place, parent: Node) => boolean) {
  const places: Place[] = [];
  doc.descendants((node, pos, parent) => {
    if (parent !== null && wanted({ node, pos }, parent))
      places.push({ node, pos });
  });
  return places;
}

const named = (node: Node, ...types: string[]): boolean =>
  types.includes(node.type.name);

/** The texts of each kind a word is added to. */
const TEXT_KINDS: Record<string, (node: Node, parent: Node) => boolean> = {
  paragraph: (node, parent) => named(node, 'paragraph') && named(parent, 'doc'),
  heading: (node) => named(node, 'heading'),
  cell: (node, parent) =>
    named(node, 'paragraph') && named(parent, 'table_cell', 'table_header'),
  'list item': (node, parent) =>
    named(node, 'paragraph') &&
    named(parent, 'list_item') &&
    parent.firstChild === node,
};

/** The places of each text kind. */
const textPlaces = (doc: Node): Record<string, Place[]> =>
  Object.fromEntries(
    Object.entries(TEXT_KINDS).map(([kind, isOfKind]) => [
      kind,
      placesOf(doc, ({ node }, parent) => isOfKind(node, parent)),
    ]),
  );

/** The rows or bullets that are copied, removed and moved; `index` counts the rendered `tr` or `li`. */
function itemPlaces(doc: Node, type: 'table_row' | 'list_item') {
  return placesOf(doc, ({ node }) => named(node, type, 'table_header_row'))
    .filter(({ node }) => type === 'table_row' || named(node, type))
    .map((place, index) => ({ ...place, index }))
    .filter(
      ({ node, pos }) =>
        named(node, type) &&
        // A one-line row or bullet with a neighbour: a number after it would change too.
        node.childCount > 0 &&
        (type === 'table_row' ||
          (node.childCount === 1 &&
            node.attrs.listType === 'bullet' &&
            !placesOf(node, (inner) => named(inner.node, 'hardbreak'))
              .length)) &&
        doc.resolve(pos).nodeBefore?.type === node.type,
    );
}

type Change = { added: string[]; removed: string[] };

function changedLines(before: string, after: string): Change {
  const linesOf = (pick: 'added' | 'removed') =>
    diffLines(before, after)
      .filter((part) => part[pick])
      .flatMap((part) => part.value.replace(/\n$/, '').split('\n'))
      .filter((line) => !/^[ \t>]*$/.test(line));
  return { added: linesOf('added'), removed: linesOf('removed') };
}

/** Everything outside the top-level block at `pos` is in the saved text as it was. */
function restIsIntact(view: EditorView, pos: number, saved: string): boolean {
  const source = markdownSourceKey.getState(view.state)?.current;
  const block = source?.blocks?.[view.state.doc.resolve(pos).index(0)];
  return (
    block != null &&
    source != null &&
    saved.startsWith(source.source.slice(0, block.from)) &&
    saved.endsWith(source.source.slice(block.to))
  );
}

type Tally = { edits: number; failures: string[] };

it('finds places for every kind of edit in the composed examples', async () => {
  const found: Record<string, number> = {};
  for (const source of Object.values(PRESERVATION_EXAMPLES)) {
    const editor = await openEditor(source);
    const { doc } = editor.view.state;
    for (const [kind, places] of Object.entries({
      ...textPlaces(doc),
      table_row: itemPlaces(doc, 'table_row'),
      list_item: itemPlaces(doc, 'list_item'),
    }))
      found[kind] = (found[kind] ?? 0) + places.length;
    editor.destroy();
  }
  expect(Object.keys(found).filter((kind) => found[kind] === 0)).toEqual([]);
});

describe.each(documents)('%s', (name, source) => {
  it('keeps what was not edited', async () => {
    const editor = await openEditor(source);
    const { view } = editor;
    const { doc } = view.state;
    const before = meaningOf(source);
    const meaning = written(before);
    const keepsForm = !(name in FORM_LOSS_EXAMPLES);
    const tally: Tally = { edits: 0, failures: [] };

    /** One edit, its check, and the step back. */
    const check = (
      what: string,
      pos: number,
      edit: () => void,
      expected: { added: number; removed: number; meaning: string },
      read: (saved: string) => string = (saved) => written(meaningOf(saved)),
    ): void => {
      edit();
      const saved = editor.markdown();
      const { added, removed } = changedLines(source, saved);
      const report = (problem: string) =>
        tally.failures.push(
          `${what}: ${problem}\n${[...removed.slice(0, 4).map((line) => `- ${line.slice(0, 160)}`), ...added.slice(0, 4).map((line) => `+ ${line.slice(0, 160)}`)].join('\n')}`,
        );
      if (
        keepsForm &&
        (added.length !== expected.added || removed.length !== expected.removed)
      )
        report(`+${added.length} −${removed.length} lines`);
      if (read(saved) !== expected.meaning) report('another meaning');
      undo(view.state, view.dispatch);
      if (editor.state.getState().changed)
        report('changed after the step back');
      if (keepsForm && !restIsIntact(view, pos, saved))
        report('the rest is rewritten');
      tally.edits += 1;
    };

    expect(editor.markdown()).toBe(source);

    for (const [kind, places] of Object.entries(textPlaces(doc))) {
      for (const { node, pos } of evenly(places, PLACES_OF_A_KIND))
        check(
          `a word in a ${kind} «${node.textContent.slice(0, 60)}»`,
          pos,
          () =>
            view.dispatch(
              view.state.tr.insertText(` ${WORD}`, pos + node.nodeSize - 1),
            ),
          { added: 1, removed: 1, meaning },
          (saved) => {
            expect(saved.split(WORD)).toHaveLength(2);
            return written(meaningOf(saved.replace(` ${WORD}`, '')));
          },
        );
    }

    for (const [type, tag] of [
      ['table_row', 'tr'],
      ['list_item', 'li'],
    ] as const) {
      const places = itemPlaces(doc, type);
      const edited = (index: number, change: (item: Element) => void) => {
        const root = before.cloneNode(true);
        if (!(root instanceof HTMLElement)) throw new Error('not an element');
        change(root.querySelectorAll(tag)[index]);
        return written(root);
      };
      for (const { node, pos, index } of evenly(places, PLACES_OF_A_KIND)) {
        const label = `«${node.textContent.slice(0, 60)}»`;
        check(
          `a copy of ${type} ${label}`,
          pos,
          () => view.dispatch(view.state.tr.insert(pos, node)),
          {
            added: 1,
            removed: 0,
            meaning: edited(index, (item) => item.after(item.cloneNode(true))),
          },
        );
        check(
          `${type} ${label} removed`,
          pos,
          () => view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize)),
          {
            added: 0,
            removed: 1,
            meaning: edited(index, (item) => item.remove()),
          },
        );
        check(`${type} ${label} moved up`, pos, () => moveUpAt(view, pos), {
          added: 1,
          removed: 1,
          meaning: edited(index, (item) =>
            item.previousElementSibling?.before(item),
          ),
        });
      }
    }

    console.info(
      `${name}: ${tally.edits} edits, ${tally.failures.length} problems`,
    );
    editor.destroy();
    expect(tally.failures).toEqual([]);
  });
});
