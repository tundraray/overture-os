import { parserCtx } from '@milkdown/kit/core';
import { imageSchema } from '@milkdown/kit/preset/commonmark';
import {
  DOMParser,
  Fragment,
  Slice,
  type Node,
  type NodeType,
} from '@milkdown/kit/prose/model';
import { Plugin } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

/** Nothing is left to read: no text and nothing that stands for itself, as a formula or a chart does. */
function isBlank(content: Fragment): boolean {
  let blank = true;

  content.descendants((node) => {
    if (node.isText ? node.text?.trim() !== '' : node.isLeaf) blank = false;
  });

  return blank;
}

/** The content without its pictures and the lines that held nothing else; the same object when it has no pictures. */
function withoutPictures(content: Fragment, picture: NodeType): Fragment {
  const kept: Node[] = [];
  let found = false;

  for (const node of content.content) {
    const inner = withoutPictures(node.content, picture);
    if (node.type !== picture && inner === node.content) {
      kept.push(node);
      continue;
    }

    found = true;
    if (node.type === picture || (node.isTextblock && isBlank(inner))) continue;

    // A cell or an item keeps the empty line it cannot be without.
    const rest = node.type.createAndFill(node.attrs, inner, node.marks);
    if (rest !== null) kept.push(rest);
  }

  return found ? Fragment.from(kept) : content;
}

const PICTURE_IN_HTML = /<img\b|\bdata-image-src=/i;

/**
 * Pictures never come into a document from the clipboard. The text around them is pasted by the library, and
 * `onLeftOut` hears that a picture was left out; a paste with nothing but pictures changes nothing.
 */
export const pastePictures = (onLeftOut: () => void) =>
  $prose((ctx) => {
    const picture = imageSchema.type(ctx);
    const { schema } = picture;
    return new Plugin({
      props: {
        // The schema does not read an `<img>`; here it is read to be taken out with its line.
        clipboardParser: new DOMParser(schema, [
          { tag: 'img', node: picture.name },
          ...DOMParser.fromSchema(schema).rules,
        ]),
        transformPasted: (slice, view) => {
          // A move inside the document is not a paste.
          if (view.dragging !== null) return slice;

          const content = withoutPictures(slice.content, picture);
          if (content === slice.content) return slice;

          const open = Slice.maxOpen(content);
          return new Slice(
            content,
            Math.min(slice.openStart, open.openStart),
            Math.min(slice.openEnd, open.openEnd),
          );
        },
        handlePaste: (view, { clipboardData }, slice) => {
          if (clipboardData === null) return false;

          const text = clipboardData.getData('text/plain');
          const html = clipboardData.getData('text/html');
          if (text === '' && html === '') {
            const files = Array.from(clipboardData.files);
            if (!files.some(({ type }) => type.startsWith('image/'))) {
              return false;
            }

            onLeftOut();
            return true;
          }
          // Code takes the text as it is.
          if (text !== '' && view.state.selection.$from.parent.type.spec.code) {
            return false;
          }
          // The library reads a text without HTML, and one copied from VS Code, as Markdown.
          if (
            html === '' ||
            clipboardData.getData('vscode-editor-data') !== ''
          ) {
            const { content } = ctx.get(parserCtx)(text);
            const rest = withoutPictures(content, picture);
            if (rest === content) return false;

            onLeftOut();
            return isBlank(rest);
          }
          if (!PICTURE_IN_HTML.test(html)) return false;

          onLeftOut();
          return isBlank(slice.content);
        },
      },
    });
  });
