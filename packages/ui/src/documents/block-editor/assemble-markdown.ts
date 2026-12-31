import {
  markdownSourceKey,
  parserCtx,
  schemaCtx,
  serializerCtx,
  sourceParserCtx,
} from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import type { Node } from '@milkdown/kit/prose/model';
import type { EditorState } from '@milkdown/kit/prose/state';
import { getMarkdown } from '@milkdown/kit/utils';

import type { AppLogger } from '../../app-platform';

import { keepSourceLines, type KeptLines } from './keep-lines';

type OldBlock = { node: Node; source: string };

/** The blocks of `nodes` without an equal one in `others`; an equal pair is used up. */
function withoutEqual<T extends { node: Node }>(
  blocks: readonly T[],
  others: readonly Node[],
): T[] {
  const left = [...others];
  return blocks.filter(({ node }) => {
    const at = left.findIndex((other) => other.eq(node));
    if (at !== -1) left.splice(at, 1);

    return at === -1;
  });
}

const childrenOf = (doc: Node): Node[] =>
  Array.from({ length: doc.childCount }, (_, index) => doc.child(index));

/**
 * The document as Markdown. The library keeps the source of untouched blocks and writes the changed ones anew; a
 * changed block then gets back the source of the lines the edit left alone, as long as the document still reads the
 * same.
 */
export function assembleMarkdown(
  ctx: Ctx,
  state: EditorState,
  logger: AppLogger,
): string {
  const saved = markdownSourceKey.getState(state)?.current;

  // The serializer ends a text with a line break; a source without one stays without it.
  const written = saved?.source.endsWith('\n')
    ? getMarkdown()(ctx)
    : getMarkdown()(ctx).replace(/\n$/, '');

  if (!saved?.blocks || written === saved.source) return written;

  const parse = ctx.get(parserCtx);
  const serialize = ctx.get(serializerCtx);
  const document = ctx.get(schemaCtx).topNodeType;

  const write = (node: Node) =>
    serialize(document.create(null, node)).trimEnd();

  const places = ctx.get(sourceParserCtx)(written).source;
  const doc = places?.doc;
  if (
    doc === undefined ||
    (!doc.eq(state.doc) && serialize(doc) !== serialize(state.doc))
  ) {
    logger.warn('document editor: the saved text reads differently', {
      reason: 'the Markdown of the edit does not parse into its blocks',
    });
  }
  if (!places?.blocks) return written;

  const savedNodes = childrenOf(saved.doc);

  const now = childrenOf(places.doc).flatMap((node, index) => {
    const place = places.blocks?.[index];
    return place ? [{ node, place }] : [];
  });

  const old: OldBlock[] = savedNodes.flatMap((node, index) => {
    const place = saved.blocks?.[index];
    return place
      ? [{ node, source: saved.source.slice(place.from, place.to) }]
      : [];
  });

  const lost = withoutEqual(
    old,
    now.map(({ node }) => node),
  );

  const changed = withoutEqual(now, savedNodes);

  const kept = now.flatMap((block) => {
    const { node, place } = block;
    const after = written.slice(place.from, place.to);
    if (!changed.includes(block)) {
      // An edit Markdown does not hold, as a space at the end of a cell, leaves the block as it was.
      const same = old.filter((one) => one.node.eq(node));
      return same.length === 0 || same.some(({ source }) => source === after)
        ? []
        : [{ place, text: same[0].source }];
    }

    let best: (KeptLines & { from: OldBlock }) | null = null;

    for (const from of lost) {
      if (from.node.type !== node.type) continue;

      const lines = keepSourceLines(from.source, write(from.node), after);
      if (lines !== null && lines.kept > (best?.kept ?? 0)) {
        best = { ...lines, from };
      }
    }

    if (best === null) return [];

    lost.splice(lost.indexOf(best.from), 1);
    return parse(best.text).eq(parse(after))
      ? [{ place, text: best.text }]
      : [];
  });

  const refined = kept.reduceRight(
    (text, { place, text: lines }) =>
      text.slice(0, place.from) + lines + text.slice(place.to),
    written,
  );

  return refined === written || parse(refined).eq(places.doc)
    ? refined
    : written;
}
