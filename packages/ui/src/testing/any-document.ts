import fc from 'fast-check';

/** Words the serializer writes as they are here. */
const PLAIN_WORDS = [
  'one',
  'Привет',
  '👍🏽',
  '**b**',
  '*мир*',
  '~~del~~',
  '`c`',
  '\\*',
  '[1]',
  '$5',
  '$x_1$',
  '$a_1 * b * c$',
  '\\(n > 1\\)',
  '[b](https://b.test)',
];

/** Words the serializer would write in another way. */
const UNUSUAL_WORDS = [
  '__да__',
  '_нет_',
  '`` a`b ``',
  '\\_',
  '&amp;',
  '&copy;',
  '<https://c.test>',
  '![p](https://p.test/x.png "t")',
  '<b>i</b>',
  'a<br>b',
  'two  spaces',
];

/**
 * Blocks with a text in place of each `%`. Left out, because more than the edited line changes in the saved text:
 * - `[a][x]` with `[x]: https://x.test` below, all in the edited block: it becomes `[a](https://x.test)` on every line,
 *   and the line of the address is taken out;
 * - `* $x$` with a list or a chart inside: an empty line comes after the formula, and the list gets other spaces;
 * - `*  a` with an edited `   + b` inside: every item of the list gets one space after its mark;
 * - `Title` with `===` below: it becomes `# Title`;
 * - `- [ ]  a`, with two spaces: the second one becomes `&#x20;`.
 */
const BLOCKS = [
  '%',
  '%\n%  \n%\\\n%',
  '##  %',
  '* Item %\n  +   %\n  + %\n*  %',
  '+ %\n\n+ %\n\n  %\n\n+ %',
  '3)  %\n4)  %',
  '* [ ] %\n*  [x] %',
  '|%|two|\n|:-|--:|\n|  %|`c`  |',
  '% | two\n-|-',
  '*  Errors %\n   ```inline-vis title="T"\n   <div>\n     chart</div>\n   ```\n*  %',
  '- ```mermaid\n  graph TD\n  ```\n\n  %',
  '%\n\\[\nE = mc^2\n\\]',
  '> %\n>\n> $$\n> a\n> + b\n> $$\n>\n> ```mermaid\n> graph LR\n> ```',
];

const FIXED_BLOCKS = [
  'Title\n===',
  '### Closed ###',
  '```js\nconst a = `b`;\n\n\n  c\n```',
  '~~~\n``` in\n~~~',
  '    indented code',
  '```mermaid\ngraph TD\n```',
  '$$\na\n+ b\n$$',
  '<div>\n<b>raw</b>\n</div>',
  '<!-- comment -->',
  '***',
  '- - -',
  '> quote\nlazy\n> > deep',
  'A link by name: [a][x]',
  '[x]: https://x.test',
  'Note [^1]\n\n[^1]: text',
  '  indented, with spaces after  ',
];

const quoted = (block: string): string => block.replaceAll(/^/gm, '> ');

const inItem = (block: string): string =>
  `- ${block.replaceAll(/\n(?=.)/g, '\n  ')}`;

const text = (words: readonly string[]) =>
  fc
    .array(fc.constantFrom(...words), { minLength: 1, maxLength: 3 })
    .map((chosen) => chosen.join(' '));

const anyText = text([...PLAIN_WORDS, ...UNUSUAL_WORDS]);

const layout = fc
  .tuple(
    fc.constantFrom(...BLOCKS),
    fc.constantFrom((block: string) => block, quoted, inItem),
  )
  .map(([block, wrap]) => wrap(block));

/** A block whose texts are `texts`, in order. */
const fill = (block: string, texts: readonly string[]): string => {
  const left = [...texts];
  return block.replaceAll('%', () => left.shift() ?? 'one');
};

const fourTexts = fc.array(anyText, { minLength: 4, maxLength: 4 });

const block = fc.oneof(
  fc.tuple(layout, fourTexts).map(([slots, texts]) => fill(slots, texts)),
  fc.constantFrom(...FIXED_BLOCKS),
);

/** A block with the word `Edited` in one of its texts. */
const editedBlock = fc
  .tuple(layout, fourTexts, text(PLAIN_WORDS), fc.nat())
  .map(([slots, texts, before, index]) =>
    fill(
      slots,
      texts.with(index % (slots.split('%').length - 1), `${before} Edited`),
    ),
  );

const blocks = fc
  .array(fc.tuple(block, fc.constantFrom('\n\n', '\n\n\n', '\n \n')), {
    maxLength: 2,
  })
  .map((all) => all.flat().join(''));

/**
 * Any characters, with those that make markup often. Without `\r`: an edit can turn a lone one into `\n`, and `\r\n` into
 * `\n` in a document of one table.
 */
const anyCharacters = fc
  .string({
    unit: fc.oneof(
      fc.constantFrom(...'\n\n\n  \t*_-+#>|`~$\\[]()<>&;:!=/1.xя'.split('')),
      fc.constantFrom('\n- ', '\n> ', '\n```', '\n$$\n', '<div>', '\n|a|\n|-|'),
      fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }),
    ),
    maxLength: 30,
  })
  .map((characters) => characters.replaceAll('\r', ''));

const around = fc.oneof({ weight: 3, arbitrary: blocks }, anyCharacters);

/**
 * A document with the word `Edited` in the block between the paragraphs `Above` and `Below`. The paragraphs hide two
 * changes of the saved text: several empty lines beside the edited block become one, and `[x]: https://x.test` is lost
 * when the edited block is the only other one.
 */
export const documentWithEditedBlock = fc
  .tuple(around, editedBlock, around)
  .map(
    ([start, edited, end]) =>
      `${start}\n\nAbove\n\n${edited}\n\nBelow\n\n${end}`,
  );
