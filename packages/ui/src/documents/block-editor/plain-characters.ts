import { escapeCurrencyDollars } from '@assistant-ui/react-markdown';

const asReference = (character: string): string =>
  `&#${character.charCodeAt(0)};`;

/** The names of the links whose addresses stand apart from the text, as `[name]: address`. */
export const definedNames = (source: string): ReadonlySet<string> =>
  new Set(
    [...source.matchAll(/^[ \t>]*\[([^\]\n]+)\]:/gm)].map((match) =>
      match[1].trim().toLowerCase(),
    ),
  );

/** `rest`, the text after a `[`, reads as plain text: no link, footnote, task or formula tag starts there. */
function opensNothing(rest: string, names: () => ReadonlySet<string>): boolean {
  const name = /^([^[\]\\\n]*)\](?![([:])/.exec(rest)?.[1];
  return (
    name !== undefined &&
    !/^(?:\^|\/|[ xX]?$)/.test(name) &&
    !names().has(name.trim().toLowerCase())
  );
}

/**
 * A text the serializer wrote, with its brackets and dollars safe for the reading view, which takes `\[`, `\(` and a
 * pair of dollars for a formula: a typed character stays a character.
 *
 * @param names the names of links defined apart, read only when a bracket needs them
 * @param after what the serializer writes right after the text
 * @param whole the text is all its block holds, so a dollar in it has no pair outside
 */
export function plainCharacters(
  written: string,
  {
    after,
    whole,
    names,
  }: { after: string; whole: boolean; names: () => ReadonlySet<string> },
): string {
  const brackets = written
    .replaceAll(/\\\\(?=\\?[()[\]])/g, asReference('\\'))
    .replaceAll(
      /\\([()[\]])/g,
      (_escaped, bracket: string, at: number, all: string) =>
        bracket === '[' && opensNothing(all.slice(at + 2) + after, names)
          ? '['
          : asReference(bracket),
    );

  const dollars = brackets.match(/(?<!\\)\$/g)?.length ?? 0;
  if (dollars === 0 || (whole && dollars === 1)) return brackets;

  // The first pass marks the money, which reads as text as it is; every other dollar could open a formula.
  return escapeCurrencyDollars(brackets).replaceAll(
    /\\(.)|\$/gs,
    (found, escaped: string | undefined) => {
      if (escaped === undefined) return '\\$';

      return escaped === '$' ? '$' : found;
    },
  );
}
