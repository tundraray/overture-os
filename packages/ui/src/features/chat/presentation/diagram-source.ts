/** The data of a flowchart node, `A@{ … }`: as in Mermaid, a brace inside double quotes does not close it. */
const NODE_DATA = /@\{((?:"[^"]*"|[^"}])*)\}/g;

const QUOTED = /"[^"]*"/g;

/**
 * An `img` entry whose value is an address on another host, or a quoted text, which is skipped whole. The data is YAML:
 * entries on one line end at a comma, entries on lines of their own end with the line.
 */
const INLINE_IMAGE =
  /((?:^|,)\s*["']?img["']?\s*:\s*)(?:"\s*(?:https?:|\/\/)[^"]*"|'\s*(?:https?:|\/\/)[^']*'|(?:https?:|\/\/)[^,]*)|"[^"]*"/gi;

const LINE_IMAGE =
  /((?:^|\n)\s*["']?img["']?\s*:\s*)(?:"\s*(?:https?:|\/\/)[^"]*"|'\s*(?:https?:|\/\/)[^']*'|(?:https?:|\/\/)[^\n]*)|"[^"]*"/gi;

/**
 * The source with the external pictures of its nodes emptied, so Mermaid draws such a node as an ordinary one with its
 * label. Mermaid fetches the picture while it draws, and one that does not load fails the whole diagram.
 */
export function withoutExternalImages(source: string): string {
  return source.replaceAll(NODE_DATA, (_, data: string) => {
    const inLines = data.replaceAll(QUOTED, '').includes('\n');

    const emptied = data.replace(
      inLines ? LINE_IMAGE : INLINE_IMAGE,
      (match: string, key: string | undefined) =>
        key === undefined ? match : `${key}""`,
    );

    return `@{${emptied}}`;
  });
}
