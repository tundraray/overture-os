const RELATIVE = /^(?:[/?#]|\.{1,2}\/)/;

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

const parse = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
};

/**
 * `url` when a browser following it runs no script: an `http:`, `https:`, or
 * `mailto:` URL, or one relative to the page. Anything else, including a
 * string that is not a URL at all, is `undefined`.
 */
export function safeHref(url: string | undefined): string | undefined {
  if (typeof url !== 'string') return undefined;

  const trimmed = url.trim();
  if (trimmed === '') return undefined;

  const parsed = parse(trimmed);
  if (parsed) {
    return ALLOWED_PROTOCOLS.has(parsed.protocol) ? trimmed : undefined;
  }

  return RELATIVE.test(trimmed) ? trimmed : undefined;
}

/** An address typed by hand, by the same rule; one without a scheme, as `example.com/page`, is a web page's. */
export function typedHref(typed: string): string | undefined {
  const address = typed.trim();
  return (
    safeHref(address) ??
    (/^[^\s:/]+\.[^\s:/]+(?:[:/]\S*)?$/.test(address)
      ? safeHref(`https://${address}`)
      : undefined)
  );
}

/** A web page's link and the address shown for it, both from one parse of the URL. */
export type WebPage = {
  href: string;
  /** Host and path, with no scheme, credentials, query or fragment: what the reader can trust (source-link.md, part 3). */
  address: string;
};

/** `url` as a web page when it is an absolute `http:` or `https:` address; `null` for any other scheme or a non-URL. */
export function webPageHref(url: string): WebPage | null {
  const parsed = parse(url.trim());
  return parsed !== undefined &&
    (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    ? { href: parsed.href, address: `${parsed.host}${parsed.pathname}` }
    : null;
}
