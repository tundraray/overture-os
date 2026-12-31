/** The start of a text on one line, at most `maxLength` characters, a longer one cut at a word boundary with «…». */
export function startOf(text: string, maxLength: number): string {
  const line = text.replaceAll(/\s+/g, ' ').trim();
  if (line.length <= maxLength) return line;

  const head = line.slice(0, maxLength - 1);
  const boundary = head.lastIndexOf(' ');
  return `${(boundary > 0 ? head.slice(0, boundary) : head).trimEnd()}…`;
}
