import type { Node, Schema } from '@milkdown/kit/prose/model';
import type { TextKind } from './block-kinds';
import { imageMarkdown } from './node-looks';

const isList = (node: Node): boolean =>
  node.type.name === 'bullet_list' || node.type.name === 'ordered_list';

/** The characters of what is not text inside a line. */
function leafText(leaf: Node): string {
  if (leaf.type.name === 'hardbreak') return '\n';
  if (leaf.type.name === 'image') return imageMarkdown(leaf);
  return String(leaf.attrs.raw ?? leaf.attrs.value ?? '');
}

const plainText = (node: Node): string =>
  node.isAtom
    ? leafText(node)
    : node.textBetween(0, node.content.size, '\n', leafText);

/** What a block holds as blocks of their own: a list and a quote give theirs, a heading and code become paragraphs. */
function plainBlocks(schema: Schema, node: Node): Node[] {
  const { paragraph } = schema.nodes;
  switch (node.type.name) {
    case 'bullet_list':
    case 'ordered_list':
      return node.children.flatMap((item) => item.children);
    case 'blockquote':
      return node.children.flatMap((child) => plainBlocks(schema, child));
    case 'heading':
      return [paragraph.create(null, node.content)];
    case 'code_block':
      return node.textContent
        .split('\n')
        .map((line) =>
          paragraph.create(null, line === '' ? null : schema.text(line)),
        );
    default:
      return [node];
  }
}

/** A paragraph starts an item; another block goes into the item before it. */
function itemsOf(schema: Schema, blocks: readonly Node[]): Node[][] {
  const items: Node[][] = [];
  for (const block of blocks) {
    if (block.type === schema.nodes.paragraph) items.push([block]);
    else if (items.length > 0) items[items.length - 1].push(block);
    else items.push([schema.nodes.paragraph.create(), block]);
  }
  return items;
}

function listOf(
  schema: Schema,
  node: Node,
  kind: 'bulletList' | 'numberedList' | 'taskList',
): Node {
  const { list_item: item, ordered_list, bullet_list } = schema.nodes;
  const ordered = kind === 'numberedList';
  const attrsFor = (old: Node | null, index: number) => ({
    spread: old?.attrs.spread ?? false,
    checked: kind === 'taskList' ? (old?.attrs.checked ?? false) : null,
    listType: ordered ? 'ordered' : 'bullet',
    label: ordered ? `${index + 1}.` : '•',
  });
  const items = isList(node)
    ? node.children.map((old, index) =>
        item.create(attrsFor(old, index), old.content),
      )
    : itemsOf(schema, plainBlocks(schema, node)).map((blocks, index) =>
        item.create(attrsFor(null, index), blocks),
      );
  return (ordered ? ordered_list : bullet_list).create(
    { spread: node.attrs.spread ?? false },
    items,
  );
}

/** The blocks that stand in place of a text block once it is of another kind. */
export function turnedInto(node: Node, kind: TextKind): Node[] {
  const { schema } = node.type;
  const { paragraph, heading, blockquote, code_block } = schema.nodes;
  switch (kind) {
    case 'text':
      return plainBlocks(schema, node);
    case 'heading1':
    case 'heading2':
    case 'heading3':
      return plainBlocks(schema, node).map((block) =>
        block.type === paragraph
          ? heading.create({ level: Number(kind.slice(-1)) }, block.content)
          : block,
      );
    case 'bulletList':
    case 'numberedList':
    case 'taskList':
      return [listOf(schema, node, kind)];
    case 'quote':
      return [blockquote.create(null, node)];
    case 'code': {
      const text = plainText(node);
      return [code_block.create(null, text === '' ? null : schema.text(text))];
    }
  }
}
