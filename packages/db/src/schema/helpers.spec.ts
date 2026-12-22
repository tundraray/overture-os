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
});
