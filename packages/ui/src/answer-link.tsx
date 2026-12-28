'use client';

import {
  createContext,
  useContext,
  type ComponentProps,
  type MouseEvent,
} from 'react';
import { linkProps, type LinkPolicy } from './markdown-policy';

type SafeLink = Exclude<LinkPolicy, { kind: 'unsafe' }>;
export type LinkOpener = (href: string) => void | Promise<void>;

/** Desktop dispatches links through its tab model and main process. Web follows the anchor. */
export const AnswerLinkContext = createContext<LinkOpener | null>(null);

/** The element a fragment names: by the id as written, as footnotes have it, or by the decoded one. */
function fragmentTarget(body: Element, id: string): Element | null {
  const byId = (value: string) => body.querySelector('#' + CSS.escape(value));
  const written = byId(id);
  if (written) return written;
  try {
    return byId(decodeURIComponent(id));
  } catch {
    // A malformed escape names no element.
    return null;
  }
}

/** A fragment scrolls inside the text that holds the link; any other address goes to the opener. */
export function followLink(
  { kind, href }: SafeLink,
  link: Element,
  open: LinkOpener,
): void {
  if (kind !== 'fragment') {
    void open(href);
    return;
  }
  const body = link.closest('.aui-md');
  const id = href.slice(1);
  const target = id && body ? fragmentTarget(body, id) : body;
  target?.scrollIntoView({ block: 'center' });
}

export function AnswerLink({
  policy,
  body,
  onClick,
  ...props
}: ComponentProps<'a'> & {
  policy: SafeLink;
  /** The text a fragment scrolls in, for a link that stands outside it. */
  body?: Element;
}) {
  const open = useContext(AnswerLinkContext);
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (!open || event.defaultPrevented) return;
    event.preventDefault();
    followLink(policy, body ?? event.currentTarget, open);
  }
  return (
    <a
      {...props}
      {...linkProps(policy)}
      onClick={follow}
      onAuxClick={(event) => {
        if (open && event.button === 1) follow(event);
      }}
    />
  );
}
