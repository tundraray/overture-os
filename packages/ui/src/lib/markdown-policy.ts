import { safeHref } from '@overture-os/client';

/** How a link from untrusted model markdown is rendered. */
export type LinkPolicy =
  | { kind: 'unsafe' } // no usable href: javascript:, data:, vbscript:, not a URL
  | { kind: 'fragment'; href: string } // #id inside the message (remark-gfm footnotes)
  | { kind: 'mail'; href: string } // mailto: goes to the mail client, the document stays
  | { kind: 'new-tab'; href: string }; // http(s) and same-origin paths keep background streams alive

export function linkPolicy(url: string | undefined): LinkPolicy {
  const href = safeHref(url);
  if (href === undefined) return { kind: 'unsafe' };
  if (href.startsWith('#')) return { kind: 'fragment', href };
  if (href.toLowerCase().startsWith('mailto:')) return { kind: 'mail', href };

  return { kind: 'new-tab', href };
}

/** What an `<a>` that opens a safe link carries. */
export const linkProps = ({
  kind,
  href,
}: Exclude<LinkPolicy, { kind: 'unsafe' }>) =>
  kind === 'new-tab'
    ? { href, target: '_blank', rel: 'noopener noreferrer' }
    : { href };
