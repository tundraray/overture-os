import { holdsNul } from './helpers';
import { mcpServers } from './mcp-servers';
import { messages } from './messages';
import { toolResults } from './tool-results';

const NUL = String.fromCharCode(0);
/** The escape spelled out as six ordinary characters. */
const SPELLED = String.raw`\u0000`;

describe('columns of text from outside', () => {
  it('leaves only U+0000 out of a jsonb value, nested strings and keys included', () => {
    const written = messages.content.mapToDriverValue({
      text: `a${NUL}b "${SPELLED}" \\${NUL}\n`,
      items: [{ [`k${NUL}ey`]: `${NUL}ы`, count: 0, none: null }],
    });

    expect(JSON.parse(written as string)).toEqual({
      text: `ab "${SPELLED}" \\\n`,
      items: [{ key: 'ы', count: 0, none: null }],
    });
  });

  it.each([
    ['a high half at a cut', '😀'.slice(0, 1), '\uFFFD'],
    ['a low half', `${'😀'.slice(1)}!`, '\uFFFD!'],
    ['a half spelled out stays', String.raw`\ud83d`, String.raw`\ud83d`],
  ])('replaces only a lone surrogate half: %s', (_name, text, expected) => {
    const written = messages.content.mapToDriverValue({ [text]: text });

    expect(JSON.parse(written as string)).toEqual({ [expected]: expected });
  });

  it('leaves only U+0000 out of a text value', () => {
    expect(toolResults.text.mapToDriverValue(`a${NUL}b ${SPELLED}`)).toBe(
      `ab ${SPELLED}`,
    );
  });

  it('leaves only U+0000 out of the names of the tools not reviewed', () => {
    expect(mcpServers.newTools.mapToDriverValue([`a${NUL}b`, 'c'])).toBe(
      '{"ab","c"}',
    );
  });
});

describe('holdsNul finds U+0000 wherever a value from outside holds it', () => {
  it.each<[string, unknown, boolean]>([
    ['a text', `a${NUL}`, true],
    ['a nested text', { items: [1, null, { text: NUL }] }, true],
    ['a key', { [`k${NUL}`]: 1 }, true],
    ['the escape spelled out', { text: SPELLED, count: 0, none: null }, false],
    [
      'a value nested past the call stack',
      JSON.parse(`${'['.repeat(100_000)}"\\u0000"${']'.repeat(100_000)}`),
      true,
    ],
  ])('%s', (_name, value, expected) => {
    expect(holdsNul(value)).toBe(expected);
  });
});
