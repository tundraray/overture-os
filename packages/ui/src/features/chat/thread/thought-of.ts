/** A code fence's line: its marks and what follows them. */
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const QUOTE_MARKS = /^\s*(?:>\s*)*/;
const LIST_MARK = /^(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
/** A Markdown heading and its text. */
const HEADING = /^\s{0,3}#{1,6}(?:\s+(.*))?$/;
/** A line that is bold as a whole. */
const BOLD_LINE = /^(\*\*|__)((?:(?!\1).)+)\1$/;
const LINK = /!?\[([^[\]]*)\]\([^()\s]*\)/g;

/** Inline code, whose text stays as it is, or emphasis marks at a word's edge: `snake_case` and `2 * 3` keep theirs. */
const INLINE_MARKS =
  /`([^`]*)`|(?<![\p{L}\p{N}*_])[*_]+(?=[^\s*_])|(?<=[^\s*_])[*_]+(?![\p{L}\p{N}*_])/gu;

/** A sentence's end: followed by a space, or at the text's end unless after a digit, where «3.» may become «3.14». */
const SENTENCE_END = /(?<![.!?…])[.!?…]+(?=\s|(?<!\d[.!?…])$)/gu;
const WORD = /[\p{L}\p{N}]/u;

const plainText = (markdown: string): string =>
  markdown.replaceAll(LINK, '$1').replaceAll(INLINE_MARKS, '$1');

const oneLine = (text: string): string => text.replaceAll(/\s+/g, ' ').trim();

/** A heading's text without marks; null — it holds no word. */
function headingText(markdown: string): string | null {
  const text = oneLine(plainText(markdown)).replace(/ #+$/, '');
  return WORD.test(text) ? text : null;
}

/** The last finished sentence of a paragraph or a list item. */
function lastSentenceOf(block: string): string | null {
  const text = plainText(block);
  let start = 0;
  let last: string | null = null;

  for (const { 0: mark, index } of text.matchAll(SENTENCE_END)) {
    const end = index + mark.length;
    const sentence = text.slice(start, end);
    if (WORD.test(sentence)) last = sentence;

    start = end;
  }

  return last === null ? null : oneLine(last);
}

/**
 * What the agent thinks about now, in the words of its reasoning: the last finished heading, else the last finished
 * sentence, without Markdown marks; null while there is neither. Code blocks are skipped, an open one too.
 */
export function thoughtOf(reasoning: string): string | null {
  const lines = reasoning.split(/\r?\n/);
  let heading: string | null = null;
  let fence: string | null = null;
  // Paragraphs and list items: a sentence never runs from one into the next.
  const blocks: string[] = [''];

  for (const [index, line] of lines.entries()) {
    const finished = index < lines.length - 1;
    const mark = FENCE.exec(line);
    if (fence !== null) {
      if (mark?.[1].startsWith(fence) && mark[2].trim() === '') fence = null;

      continue;
    }
    // A backtick after the marks makes them inline code.
    if (mark !== null && !(mark[1].startsWith('`') && mark[2].includes('`'))) {
      fence = mark[1];
      blocks.push('');
      continue;
    }

    const markdownHeading = HEADING.exec(line);
    if (markdownHeading !== null) {
      // The last line may still be written.
      if (finished) heading = headingText(markdownHeading[1] ?? '') ?? heading;

      blocks.push('');
      continue;
    }

    const bold = BOLD_LINE.exec(line.trim());
    if (bold !== null) heading = headingText(bold[2]) ?? heading;

    const text = line.replace(QUOTE_MARKS, '');
    if (text.trim() === '' || LIST_MARK.test(text)) blocks.push('');

    blocks[blocks.length - 1] +=
      text.replace(LIST_MARK, '') + (finished ? '\n' : '');
  }

  if (heading !== null) return heading;

  for (const block of blocks.toReversed()) {
    const sentence = lastSentenceOf(block);
    if (sentence !== null) return sentence;
  }

  return null;
}
