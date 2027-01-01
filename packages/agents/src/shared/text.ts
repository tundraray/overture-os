function isHighSurrogate(code: number): boolean {
  return code >= 0xd8_00 && code <= 0xdb_ff;
}

/** `end` moved back by one when the character before it is the first half of a surrogate pair. */
export function safeEnd(text: string, end: number): number {
  return end > 0 &&
    end < text.length &&
    isHighSurrogate(text.charCodeAt(end - 1))
    ? end - 1
    : end;
}

/** The last `maxChars` characters; a line break before half of them starts the text after it, on a whole line. */
export function tailOf(text: string, maxChars: number): string {
  const cut = text.length - maxChars;
  const start = safeEnd(text, cut) === cut ? cut : cut + 1;
  const tail = text.slice(start);
  const firstBreak = tail.indexOf('\n');
  return firstBreak !== -1 && firstBreak < maxChars / 2
    ? tail.slice(firstBreak + 1)
    : tail;
}

/** The start of every wrapper: the text that tells a stored result's wrapper from a plain result. */
export const STORED_RESULT_MARK = '[stored result]';

/** A tool error cut to `maxChars` with a note of how many characters were cut. */
export function cutText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;

  const end = safeEnd(text, maxChars);
  return `${text.slice(0, end)}\nresult cut by ${text.length - end} characters`;
}

/** A copy of a JSON value with every string passed through `mask`; keys stay as they are. */
export function maskValue(
  value: unknown,
  mask: (text: string) => string,
): unknown {
  if (typeof value === 'string') return mask(value);
  if (Array.isArray(value)) {
    return value.map((item: unknown) => maskValue(item, mask));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, maskValue(item, mask)]),
    );
  }

  return value;
}
