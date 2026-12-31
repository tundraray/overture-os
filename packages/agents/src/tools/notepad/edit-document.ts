import { DOCUMENT_MAX_CHARS } from '@overture-os/contracts';

/**
 * A change of a document's text: add to its end or right after a section, or replace a fragment that occurs exactly
 * once or a whole section. A section is named by its heading.
 */
export type DocumentEdit =
  | { readonly kind: 'append'; readonly text: string }
  | {
      readonly kind: 'insert_after_section';
      readonly section: string;
      readonly text: string;
    }
  | { readonly kind: 'replace'; readonly old: string; readonly new: string }
  | {
      readonly kind: 'replace_section';
      readonly section: string;
      readonly new: string;
    };

type Refusal = { readonly kind: 'refused'; readonly text: string };

type EditDecision = { readonly kind: 'text'; readonly text: string } | Refusal;

/** A heading line of a document: its level, its line and where the line starts. */
type Heading = {
  readonly level: number;
  readonly line: string;
  readonly start: number;
};

/** A section of a document: its heading, and where it ends — at the next heading of the same or a higher level. */
type Section = { readonly heading: Heading; readonly end: number };

const HEADING = /^(#{1,6})[ \t]+\S/;
const FENCE_START = /^\s*(`{3,}(?!.*`)|~{3,})/;
const FENCE_END = /^\s*(`{3,}|~{3,})\s*$/;

/** The headings of a Markdown text, without the lines inside fenced blocks. */
function headingsOf(text: string): Heading[] {
  const headings: Heading[] = [];
  let fence: string | null = null;
  let start = 0;

  for (const line of text.split('\n')) {
    if (fence === null) {
      fence = FENCE_START.exec(line)?.[1] ?? null;
      const level = HEADING.exec(line)?.[1]?.length;
      if (level !== undefined) headings.push({ level, line, start });
    } else {
      if (FENCE_END.exec(line)?.[1]?.startsWith(fence)) fence = null;
    }

    start += line.length + 1;
  }

  return headings;
}

/** A heading's words, without the `#` signs and spaces around them. */
function headingName(heading: string): string {
  return heading.replaceAll(/^[#\s]+|[#\s]+$/g, '');
}

/** The one section with this heading, or the refusal that lists the document's headings. */
function findSection(
  text: string,
  name: string,
): ({ readonly kind: 'section' } & Section) | Refusal {
  const headings = headingsOf(text);
  if (headings.length === 0) {
    return {
      kind: 'refused',
      text: 'The document has no headings, so it has no sections; change a fragment of it with notepad_replace and old.',
    };
  }

  const found = headings.filter(
    ({ line }) => headingName(line) === headingName(name),
  );

  const [heading] = found;
  const list = headings.map(({ line }) => line).join('\n');
  if (heading === undefined) {
    return {
      kind: 'refused',
      text: `The document has no section "${name}". Its headings:\n${list}`,
    };
  }
  if (found.length > 1) {
    return {
      kind: 'refused',
      text: `The document has ${found.length} sections "${name}"; change a fragment of the one you need with notepad_replace and old. The headings of the document:\n${list}`,
    };
  }

  const next = headings.find(
    ({ start, level }) => start > heading.start && level <= heading.level,
  );

  return { kind: 'section', heading, end: next?.start ?? text.length };
}

/** Two texts with a blank line between them; nothing is added next to an empty one. */
function joinBlocks(before: string, after: string): string {
  if (before === '' || after === '') return before + after;

  const breaks =
    (/\n*$/.exec(before)?.[0].length ?? 0) +
    (/^\n*/.exec(after)?.[0].length ?? 0);

  return before + '\n'.repeat(Math.max(0, 2 - breaks)) + after;
}

/** The new text of a section: it keeps its heading unless the text starts with one of the same or a higher level. */
function sectionText({ level, line }: Heading, text: string): string {
  if (text.trim() === '') return '';

  const [first] = headingsOf(text);

  const startsWithHeading =
    first !== undefined &&
    first.level <= level &&
    text.slice(0, first.start).trim() === '';

  return startsWithHeading ? text : joinBlocks(line, text);
}

/** The document with the only occurrence of a fragment replaced, or the refusal when it occurs 0 or several times. */
function replaceFragment(
  current: string,
  edit: { readonly old: string; readonly new: string },
): EditDecision {
  const places = current.split(edit.old).length - 1;
  if (places === 0) {
    return {
      kind: 'refused',
      text: 'The fragment is not in the document; read the document again with notepad_read and copy the fragment exactly.',
    };
  }
  if (places > 1) {
    return {
      kind: 'refused',
      text: `The fragment occurs ${places} times in the document; give a fragment that occurs exactly once.`,
    };
  }

  const at = current.indexOf(edit.old);
  return {
    kind: 'text',
    text: current.slice(0, at) + edit.new + current.slice(at + edit.old.length),
  };
}

function applyEdit(current: string, edit: DocumentEdit): EditDecision {
  if (edit.kind === 'append') {
    return { kind: 'text', text: joinBlocks(current, edit.text) };
  }
  if (edit.kind === 'replace') return replaceFragment(current, edit);

  const section = findSection(current, edit.section);
  if (section.kind === 'refused') return section;

  const { heading, end } = section;
  const after = current.slice(end);

  const before =
    edit.kind === 'insert_after_section'
      ? joinBlocks(current.slice(0, end), edit.text)
      : joinBlocks(
          current.slice(0, heading.start),
          sectionText(heading, edit.new),
        );

  return { kind: 'text', text: joinBlocks(before, after) };
}

/**
 * The new text of a document after an edit, or the refusal that names why: the fragment or the section is not there
 * or is there several times, or the result is longer than the document limit.
 */
export function editDocument(
  current: string,
  edit: DocumentEdit,
): EditDecision {
  const decision = applyEdit(current, edit);
  if (decision.kind === 'text' && decision.text.length > DOCUMENT_MAX_CHARS) {
    return {
      kind: 'refused',
      text: `The document would have ${decision.text.length} characters, over the limit of ${DOCUMENT_MAX_CHARS}; it now has ${current.length}. Nothing was written.`,
    };
  }

  return decision;
}
