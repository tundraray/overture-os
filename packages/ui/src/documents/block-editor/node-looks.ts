import type { Ctx } from '@milkdown/kit/ctx';
import {
  blockquoteAttr,
  bulletListAttr,
  headingAttr,
  hrAttr,
  imageSchema,
  inlineCodeAttr,
  linkSchema,
  listItemAttr,
  orderedListAttr,
  paragraphAttr,
  strongAttr,
} from '@milkdown/kit/preset/commonmark';
import {
  extendListItemSchemaForTask,
  tableCellSchema,
  tableHeaderSchema,
  tableRowSchema,
  tableSchema,
} from '@milkdown/kit/preset/gfm';
import type { DOMOutputSpec, Node } from '@milkdown/kit/prose/model';

import {
  BLOCKQUOTE_CLASS,
  BULLET_LIST_CLASS,
  HEADING_CLASSES,
  INLINE_CODE_CLASS,
  LINK_CLASS,
  linkPolicy,
  LIST_ITEM_CLASS,
  ORDERED_LIST_CLASS,
  PARAGRAPH_CLASS,
  RULE_CLASS,
  STRONG_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CLASS,
  TABLE_HEADER_CLASS,
  TABLE_ROW_CLASS,
  TABLE_WRAPPER_CLASS,
  UNSAFE_LINK_CLASS,
} from '../../lib';

const withClass = (value: string) => () => ({ class: value });

/** The text of an item stands in a paragraph here; the reading view has none in a list where no item has blank lines. */
const TIGHT_ITEM_TEXT = "[:not(:has(>li[data-spread='true']))>li>&]:my-0";

/** Gives the editor's blocks the classes of the reading view. */
export function setNodeClasses(ctx: Ctx): void {
  ctx.set(
    paragraphAttr.key,
    withClass(`${PARAGRAPH_CLASS} ${TIGHT_ITEM_TEXT}`),
  );

  ctx.set(headingAttr.key, (node) => ({
    class: HEADING_CLASSES[node.attrs.level - 1],
  }));

  ctx.set(blockquoteAttr.key, withClass(BLOCKQUOTE_CLASS));
  ctx.set(bulletListAttr.key, withClass(BULLET_LIST_CLASS));
  ctx.set(orderedListAttr.key, withClass(ORDERED_LIST_CLASS));
  ctx.set(listItemAttr.key, withClass(LIST_ITEM_CLASS));
  ctx.set(hrAttr.key, withClass(RULE_CLASS));
  ctx.set(strongAttr.key, withClass(STRONG_CLASS));
  ctx.set(inlineCodeAttr.key, withClass(INLINE_CODE_CLASS));
}

const cell =
  (tag: 'td' | 'th', look: string) =>
  (node: Node): DOMOutputSpec => {
    const { alignment } = node.attrs;
    return [
      tag,
      {
        class: look,
        align: alignment,
        style: alignment ? `text-align: ${alignment}` : null,
      },
      0,
    ];
  };

/**
 * The nodes whose element the reading view draws otherwise than the library. An image is never an `<img>`: the model
 * picks the address, and fetching it could carry the document's data away. A link with an unsafe address has none.
 */
export const ownSchemas = [
  // The library puts an empty paragraph before a block that starts an item, as in `- \`\`\`mermaid`; it is not written.
  extendListItemSchemaForTask.extendSchema((prev) => (ctx) => {
    const schema = prev(ctx);
    return {
      ...schema,
      toMarkdown: {
        ...schema.toMarkdown,
        runner: (state, node) => {
          const { firstChild } = node;

          schema.toMarkdown.runner(
            state,
            firstChild?.content.size === 0 && node.childCount > 1
              ? node.copy(node.content.cut(firstChild.nodeSize))
              : node,
          );
        },
      },
    };
  }),
  // The library wants a row under the header and adds an empty one on an edit; Markdown has tables of a header alone.
  tableSchema.extendSchema((prev) => (ctx) => ({
    ...prev(ctx),
    content: 'table_header_row table_row*',
    toDOM: () => [
      'div',
      { class: TABLE_WRAPPER_CLASS },
      ['table', { class: TABLE_CLASS }, ['tbody', 0]],
    ],
  })),
  tableRowSchema.extendSchema((prev) => (ctx) => ({
    ...prev(ctx),
    toDOM: () => ['tr', { class: TABLE_ROW_CLASS }, 0],
  })),
  tableHeaderSchema.extendSchema((prev) => (ctx) => ({
    ...prev(ctx),
    toDOM: cell('th', TABLE_HEADER_CLASS),
  })),
  tableCellSchema.extendSchema((prev) => (ctx) => ({
    ...prev(ctx),
    toDOM: cell('td', TABLE_CELL_CLASS),
  })),
  linkSchema.extendSchema((prev) => (ctx) => {
    const schema = prev(ctx);
    return {
      ...schema,
      parseDOM: [
        ...(schema.parseDOM ?? []),
        {
          tag: 'span[data-unsafe-href]',
          getAttrs: (dom) => ({ href: dom.dataset.unsafeHref }),
        },
      ],
      toDOM: (mark) => {
        const { href, title } = mark.attrs;
        const policy = linkPolicy(href);
        return policy.kind === 'unsafe'
          ? ['span', { class: UNSAFE_LINK_CLASS, 'data-unsafe-href': href }, 0]
          : ['a', { class: LINK_CLASS, href: policy.href, title }, 0];
      },
    };
  }),
  imageSchema.extendSchema((prev) => (ctx) => ({
    ...prev(ctx),
    parseDOM: [
      {
        tag: 'span[data-image-src]',
        getAttrs: (dom) => ({
          src: dom.dataset.imageSrc,
          alt: dom.dataset.imageAlt,
          title: dom.dataset.imageTitle,
        }),
      },
    ],
    toDOM: ({ attrs }) => [
      'span',
      {
        'data-image-src': attrs.src,
        'data-image-alt': attrs.alt,
        'data-image-title': attrs.title,
      },
    ],
  })),
];

/** An image node as Markdown, for the reading view to draw as a link. */
export const imageMarkdown = ({ attrs }: Node): string =>
  `![${String(attrs.alt).replaceAll(/[\\[\]]/g, '\\$&')}](<${String(attrs.src).replaceAll(/[\\<>]/g, encodeURIComponent)}>)`;
